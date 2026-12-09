"""Example analysis of a MyFintessPal export.

Usage:
    pip install pandas
    python analysis/example_analysis.py path/to/myfintesspal.sqlite3

Shows three questions the data set is designed for:
1. How does my estimated 1RM develop (filtered vs. raw)?
2. Is my RIR self-assessment calibrated? (prescribed vs. achieved reps)
3. Does morning readiness predict session performance?
"""

import sqlite3
import sys

import pandas as pd

db = sys.argv[1] if len(sys.argv) > 1 else "myfintesspal.sqlite3"
con = sqlite3.connect(db)

# 1. e1RM trajectories -------------------------------------------------------
hist = pd.read_sql("SELECT key, date, value, variance, observation FROM state_history WHERE key LIKE 'e1rm:%'", con,
                   parse_dates=["date"])
hist["sd"] = hist["variance"] ** 0.5
for key, g in hist.groupby("key"):
    first, last = g.iloc[0], g.iloc[-1]
    weeks = max((last.date - first.date).days / 7, 1e-9)
    print(f"{key:35s} {first.value:6.1f} -> {last.value:6.1f} kg "
          f"(±{last.sd:.1f}), {100 * (last.value / first.value - 1) / weeks:+.2f} %/Woche")

# 2. RIR calibration ---------------------------------------------------------
sets = pd.read_sql("SELECT * FROM sets WHERE set_type='work' AND load_kg IS NOT NULL", con)
if not sets.empty:
    sets["rep_error"] = sets["reps"] - sets["target_reps"]
    print("\nWiederholungen über/unter Vorgabe (Ist − Soll):")
    print(sets.groupby("exercise_id")["rep_error"].describe()[["count", "mean", "std"]].round(2))

# 3. Readiness vs. performance -----------------------------------------------
q = """
SELECT w.date, r.composite, s.exercise_id, MAX(s.load_kg * (1 + (s.reps + COALESCE(s.rir, 2)) / 30.0)) AS e1rm
FROM sets s JOIN workouts w ON w.id = s.workout_id
LEFT JOIN readiness r ON r.date = w.date AND r.user_id = w.user_id
WHERE s.set_type = 'work' AND s.load_kg IS NOT NULL
GROUP BY w.id, s.exercise_id
"""
perf = pd.read_sql(q, con).dropna()
if len(perf) > 5:
    perf["rel"] = perf.groupby("exercise_id")["e1rm"].transform(lambda x: x / x.rolling(5, min_periods=1).mean())
    print(f"\nKorrelation Readiness ↔ relative Tagesleistung: r = {perf['composite'].corr(perf['rel']):.2f} "
          f"(n = {len(perf)})")
