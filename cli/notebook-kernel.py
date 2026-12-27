"""Private, stateful process for explicitly approved native Python cells."""

import ast
import contextlib
import datetime as dt
import json
import math
import os
import reprlib
import sys
from decimal import Decimal


MAX_BYTES = 4 * 1024 * 1024
TOO_LARGE = "Publish up to 10,000 rows, 32 columns and 4 MiB."


def encoded(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


class Output:
    """One bounded byte budget across Python stdout, stderr and expression output."""

    encoding = "utf-8"

    def __init__(self):
        self.data = bytearray()
        self.truncated = False

    def write(self, value):
        free = 65500 - len(self.data)
        chunk = value[:free].encode("utf-8", "replace")
        if len(value) > free or len(chunk) > free:
            self.truncated = True
        self.data.extend(chunk[:free])
        return len(value)

    def flush(self):
        pass

    def isatty(self):
        return False

    def text(self):
        suffix = "\n… Output truncated at 64 KiB." if self.truncated else ""
        return self.data.decode("utf-8", "ignore") + suffix


def from_sql(kind, value):
    if value is None or kind == "VARCHAR":
        return value
    if kind == "BOOLEAN":
        return value == "true"
    if kind == "DATE":
        return dt.date.fromisoformat(value)
    if kind == "TIMESTAMP":
        return dt.datetime.fromisoformat(value)
    if kind.startswith("DECIMAL("):
        return Decimal(value)
    if kind in ("FLOAT", "DOUBLE"):
        return float(value)
    return int(value)


def scalar(value):
    if value is None:
        return None
    kind = type(value)
    if kind is str:
        if "\x00" in value:
            raise ValueError("Remove NUL characters before publishing.")
        return value
    if kind is bool:
        return "true" if value else "false"
    if kind is int and -(2**127) <= value < 2**128:
        return str(value)
    if kind is float and math.isfinite(value):
        return repr(value)
    if kind is Decimal and value.is_finite():
        # Check bounds before expanding scientific notation into fixed point.
        if value.adjusted() < 38 and value.as_tuple().exponent >= -38:
            return format(value, "f")
    if kind is dt.date:
        return value.isoformat()
    if kind is dt.datetime and value.tzinfo is None:
        return value.isoformat(" ")
    raise ValueError("Use text, booleans, supported finite numbers, dates, naive timestamps or None.")


def column_type(kinds, values):
    if not kinds:
        return "VARCHAR"
    if kinds == {int}:
        numbers = [int(x) for x in values]
        low, high = min(numbers), max(numbers)
        if -(2**63) <= low and high < 2**63:
            return "BIGINT"
        if high < 2**127:
            return "HUGEINT"
        if low >= 0:
            return "UHUGEINT"
    elif kinds <= {Decimal, int}:
        whole = scale = 0
        for value in values:
            left, _, right = value.partition(".")
            whole = max(whole, len(left.lstrip("-0")))
            scale = max(scale, len(right))
        if whole + scale <= 38:
            return "DECIMAL(%d,%d)" % (max(whole + scale, 1), scale)
    elif kinds <= {float, int}:
        if all("." in x or "e" in x or int(float(x)) == int(x) for x in values):
            return "DOUBLE"
    elif len(kinds) == 1:
        return {bool: "BOOLEAN", str: "VARCHAR", dt.date: "DATE", dt.datetime: "TIMESTAMP"}[next(iter(kinds))]
    raise ValueError("Use a consistent, lossless type in each published column.")


def as_table(records):
    rows, fields, kinds = [], [], []
    remaining = MAX_BYTES
    for item in records:
        if len(rows) >= 10000 or isinstance(item, dict) and len(item) > 32:
            raise ValueError(TOO_LARGE)
        if not isinstance(item, dict) or not item:
            raise ValueError("Publish a list of nonempty dictionaries.")
        if not fields:
            fields = list(item)
            if any(type(f) is not str or not f.strip() or len(f) > 256 or
                   any(ord(c) < 32 or ord(c) == 127 for c in f) for f in fields):
                raise ValueError("Use column names of 1 to 256 characters.")
            if len({f.lower() for f in fields}) != len(fields):
                raise ValueError("Use unique column names.")
            kinds = [set() for _ in fields]
        if len(fields) != len(item) or any(f not in item for f in fields):
            raise ValueError("Use the same fields in every published row.")
        row = []
        for index, key in enumerate(fields):
            value = item[key]
            text = scalar(value)
            if value is not None:
                kinds[index].add(type(value))
                remaining -= len(text)
                if remaining < 0:
                    raise ValueError(TOO_LARGE)
            row.append(text)
        rows.append(row)
    if not rows:
        raise ValueError("Publish at least one row to determine the field types.")
    types = [column_type(group, (row[i] for row in rows if row[i] is not None))
             for i, group in enumerate(kinds)]
    table = {"fields": fields, "types": types, "rows": rows}
    if len(encoded(table)) > MAX_BYTES:
        raise ValueError(TOO_LARGE)
    return table


def run_cell(command, namespace, publish, result):
    result["id"] = command["id"]
    output = Output()
    filename = "<cell %s>" % command["id"]
    with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
        try:
            table = command["snapshot"]
            if table is not None:
                namespace["sql_rows"] = [
                    {f: from_sql(t, v) for f, t, v in zip(table["fields"], table["types"], row)}
                    for row in table["rows"]
                ]
            namespace["publish"] = publish
            tree = ast.parse(command["source"], filename)
            last = tree.body.pop() if tree.body and isinstance(tree.body[-1], ast.Expr) else None
            expression = compile(ast.Expression(last.value), filename, "eval") if last else None
            exec(compile(tree, filename, "exec"), namespace)
            if expression is not None:
                value = eval(expression, namespace)
                if value is not None:
                    display = reprlib.Repr()
                    display.maxstring = display.maxother = 8192
                    print(display.repr(value))
        except BaseException as exc:
            result.pop("table", None)
            line = exc.lineno if isinstance(exc, SyntaxError) else None
            trace = exc.__traceback__
            while trace:
                if trace.tb_frame.f_code.co_filename == filename:
                    line = trace.tb_lineno
                trace = trace.tb_next
            if line:
                result["line"] = line
            message = type(exc).__name__ + ": " + str(exc)[:2048]
            result["error"] = message.encode("utf-8", "replace")[:2048].decode("utf-8", "ignore")
    result["text"] = output.text()


def main():
    # Native libraries and input() cannot accidentally write to or consume
    # the command stream. This is framing for trusted code, not isolation.
    commands = os.fdopen(os.dup(0), "rb")
    replies = os.fdopen(os.dup(1), "wb")
    with open(os.devnull, "r+b") as sink:
        os.dup2(sink.fileno(), 0)
        os.dup2(sink.fileno(), 1)
    namespace = {"__name__": "__main__"}

    # Keep aliases to publish working across cells without capturing an old reply.
    def publish(rows):
        if "table" in response:
            raise ValueError("Publish one result per cell.")
        response["table"] = as_table(rows)

    for request in commands:
        response = {}
        run_cell(json.loads(request), namespace, publish, response)
        replies.write(encoded(response) + b"\n")
        replies.flush()
        del request, response


if __name__ == "__main__":
    main()
