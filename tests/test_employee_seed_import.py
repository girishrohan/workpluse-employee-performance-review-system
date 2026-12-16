import sqlite3
import tempfile
from pathlib import Path

import pandas as pd

from database.db_manager import import_records_from_df


def test_employee_csv_import_is_idempotent_and_populates_profile_fields():
    rows = pd.DataFrame([
        {
            "employee_code": "WP-TEST-001",
            "employee_name": "Avery Bennett",
            "department": "Engineering",
            "experience_years": 4.0,
            "attendance_rate": 91.0,
            "task_completion_rate": 88.0,
            "training_hours": 20.0,
            "previous_performance": 3.8,
            "performance_category": "High",
            "review_date": "2026-03-15",
        },
        {
            "employee_code": "WP-TEST-002",
            "employee_name": "Aisha Adams",
            "department": "Finance",
            "experience_years": 2.0,
            "attendance_rate": 86.0,
            "task_completion_rate": 82.0,
            "training_hours": 16.0,
            "previous_performance": 3.4,
            "performance_category": "Moderate",
            "review_date": "2026-03-15",
        },
    ])

    with tempfile.TemporaryDirectory() as directory:
        db_path = str(Path(directory) / "employees.db")
        inserted, skipped = import_records_from_df(rows, db_path)
        assert (inserted, skipped) == (2, 0)

        inserted_again, skipped_again = import_records_from_df(rows, db_path)
        assert (inserted_again, skipped_again) == (0, 2)

        connection = sqlite3.connect(db_path)
        try:
            employees = connection.execute(
                "SELECT employee_code, designation, joining_date, email FROM employees"
            ).fetchall()
            review_count = connection.execute(
                "SELECT COUNT(*) FROM performance_records"
            ).fetchone()[0]
        finally:
            connection.close()

    assert len(employees) == 2
    assert all(title and hire_date and email for _, title, hire_date, email in employees)
    assert review_count == 2
