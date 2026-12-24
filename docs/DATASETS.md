# Seven questions to try in datavibes

Start with **NYC taxis** for one small Parquet file, **home electricity** for a CSV with a known answer, or **USDA foods** for a two-table join.

Download from the publisher first. Extract ZIPs outside the workspace. Open the indicated files and use the short table names shown below. CSV columns start as text, so the examples convert measurements explicitly. A failed `TRY_CAST` produces a null that `avg` and `median` skip. Compare the count of valid values to the total before trusting a result.

Downloads contact the publisher. After downloading, you can disconnect before opening the local workspace. Use public examples while evaluating [privacy and security](../SECURITY.md). Keep personal identifiers, precise locations, and individual health or financial records out of screenshots. Share aggregate answers and source links.

## 1. Which hour has the longest typical cab ride?

Open [January 2024 green taxis](https://d37ci6vzurychx.cloudfront.net/trip-data/green_tripdata_2024-01.parquet) as `taxi` (1.36 MB). This query measures distance and excludes nonpositive readings. Hours with few trips can lead the ranking.

```sql
SELECT hour(lpep_pickup_datetime) AS pickup_hour,
       count(*) AS trips, median(trip_distance) AS median_miles
FROM bronze.taxi
WHERE trip_distance > 0 AND lpep_pickup_datetime IS NOT NULL
GROUP BY 1 ORDER BY 3 DESC, 1
```

**Check your result.** Of 56,551 trips, 2,870 have a nonpositive distance. The remaining 53,681 put the 05:00 hour first with a median of 3.28 miles over 263 trips.

For a larger run, open [January 2024 yellow taxis](https://d37ci6vzurychx.cloudfront.net/trip-data/yellow_tripdata_2024-01.parquet) (50 MB) as `yellow`. Replace `bronze.taxi` with `bronze.yellow` and both occurrences of `lpep_pickup_datetime` with `tpep_pickup_datetime`. Of 2,964,624 trips, the filter keeps 2,904,253. [NYC TLC](https://www.nyc.gov/site/tlc/about/tlc-trip-record-data.page) publishes public trip records as submitted by providers. Review the [city’s terms](https://www.nyc.gov/main/terms-of-use) before reuse.

## 2. When do the appliances work hardest?

Save [Luis Candanedo’s CSV](https://raw.githubusercontent.com/LuisM78/Appliances-energy-prediction-data/master/energydata_complete.csv) as `energydata_complete.csv` and open it as `energy` (12 MB). Each row measures ten minutes at one house. The query uses the hour in the recorded timestamp.

```sql
SELECT substr("date", 12, 2) AS clock_hour, count(*) AS intervals,
       round(avg(try_cast(Appliances AS DOUBLE)), 2) AS mean_wh
FROM bronze.energy
GROUP BY 1 ORDER BY 3 DESC, 1
```

**Check your result.** The file has 19,735 records. The 18:00 hour leads with 190.36 Wh per interval over 823 readings. [UCI Appliances Energy Prediction](https://archive.ics.uci.edu/dataset/374/appliances+energy+prediction) is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Credit the author and describe changes when sharing.

For a longer time series, [Hebrail and Berard’s household meter](https://archive.ics.uci.edu/dataset/235/individual+household+electric+power+consumption) has 2,075,259 minute readings under the same license. Extract [the ZIP](https://archive.ics.uci.edu/static/public/235/individual+household+electric+power+consumption.zip) and convert the semicolon-delimited text to CSV locally. This separate study uses different columns and has missing readings.

## 3. Does any ride ID appear twice?

Extract the [January 2024 Jersey City ZIP](https://s3.amazonaws.com/tripdata/JC-202401-citibike-tripdata.csv.zip) (1.88 MB). Open the trip CSV as `rides`.

```sql
SELECT member_casual, count(*) AS records,
       count(*) - count(ride_id) AS missing_ids,
       count(ride_id) - count(DISTINCT ride_id) AS extra_copies
FROM bronze.rides
GROUP BY 1 ORDER BY 1
```

**Check your result.** Expect 7,918 casual rides and 42,743 member rides. Remove `member_casual,` and the last line to check for repeats across groups. All 50,661 rides have distinct IDs.

[Citi Bike](https://citibikenyc.com/system-data) splits large months across CSVs. Its [data policy](https://citibikenyc.com/data-sharing-policy) permits analysis and restricts redistribution of standalone data.

## 4. How often did a tracker record 10,000 steps?

From [the April–May 2016 Fitbit export](https://zenodo.org/records/53894/files/mturkfitbit_export_4.12.16-5.12.16.zip?download=1) (25.3 MB ZIP), open `dailyActivity_merged.csv` as `activity`. Start with the daily file before exploring minute-level records.

```sql
SELECT count(*) AS daily_records,
       count(try_cast(TotalSteps AS INTEGER)) AS valid_records,
       count_if(try_cast(TotalSteps AS INTEGER) >= 10000) AS reached_10000
FROM bronze.activity
```

This counts recorded days across trackers. Zero steps alone cannot distinguish inactivity from a device left at home. Do not add minute totals to daily totals. Credit [Furberg, Brinton, Keating, and Ortiz, RTI International](https://zenodo.org/records/53894) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and identify changes. Avoid linking participants to other records.

## 5. How much protein is in different yogurts?

Extract [USDA SR Legacy](https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip) (6.1 MB ZIP). Open `food.csv` as `food` and `food_nutrient.csv` as `food_nutrient`. Both files must come from the same release.

```sql
SELECT f.description, try_cast(n.amount AS DOUBLE) AS protein_g_per_100g
FROM bronze.food AS f
JOIN bronze.food_nutrient AS n ON f.fdc_id = n.fdc_id
WHERE n.nutrient_id = '1003' AND lower(f.description) LIKE 'yogurt%'
ORDER BY 2 DESC NULLS LAST, 1
```

The [nutrient ID](https://www.ars.usda.gov/ARSUserFiles/80400530/pdf/fndds/2019_2020_FNDDS_Doc.pdf#page=43) selects protein. The [amount](https://fdc.nal.usda.gov/docs/Download_Field_Descriptions_Oct2020.pdf#page=5) is per 100 g of food. Serving sizes differ. Credit [USDA FoodData Central](https://fdc.nal.usda.gov/) (CC0). The [October 2026 Branded Foods release](https://fdc.nal.usda.gov/download-datasets/) expands to about 3 GB. Use a local subset for browser work.

## 6. Why does a family appear five times?

Extract the Federal Reserve’s [2022 Survey of Consumer Finances summary CSV](https://www.federalreserve.gov/econres/files/scfp2022excel.zip) (3.1 MB ZIP). Open it as `families`. The extract is too wide to preview all columns together. Start with just the family and record identifiers.

```sql
SELECT count(*) AS records, count(DISTINCT YY1) AS families,
       count(DISTINCT Y1) AS imputation_records
FROM bronze.families
```

Expect **22,975 records for 4,595 families**. The [survey team](https://www.federalreserve.gov/econres/scf_2022.htm) supplied five versions of each family to account for missing values. Keep all five. Population estimates require the survey weights and imputation methods. The [Board’s reuse policy](https://www.federalreserve.gov/disclaimer.htm) places its information in the public domain unless indicated otherwise.

## 7. What is a typical competition deadlift?

Start with [IPF affiliates](https://openpowerlifting.gitlab.io/opl-csv/files/openipf-latest.zip) or try [all federations](https://openpowerlifting.gitlab.io/opl-csv/files/openpowerlifting-latest.zip). The [December 18, 2026 snapshot](https://openpowerlifting.gitlab.io/opl-csv/bulk-csv.html) listed 1,553,620 and 4,100,792 rows respectively. These links change weekly. Extract one CSV and open it as `lifts`. If memory is tight, make a local subset first.

```sql
SELECT Sex, count(*) AS entries,
       median(try_cast(Best3DeadliftKg AS DOUBLE)) AS median_kg
FROM bronze.lifts
WHERE Event = 'SBD' AND Equipment = 'Raw'
  AND try_cast(Best3DeadliftKg AS DOUBLE) > 0
GROUP BY 1 ORDER BY 1
```

The [field definitions](https://openpowerlifting.gitlab.io/opl-csv/bulk-csv-docs.html) identify full-power entries and the best successful deadlift from the first three attempts. A lifter can compete repeatedly. [OpenPowerlifting](https://openpowerlifting.gitlab.io/opl-csv/) dedicates competition data to the public domain. The files include real names.

---

Download links were checked on December 24, 2026. Sizes are approximate. A working link does not establish that the full file fits a browser tab. The workspace previews up to 200 rows. Aggregates still run over the full input unless you limit the input yourself.
