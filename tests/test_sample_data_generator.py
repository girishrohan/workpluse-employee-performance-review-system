from utils.sample_data_generator import generate_sample_employees


def test_seed_generator_caps_roster_and_generates_unique_names():
    employees = generate_sample_employees(n_samples=450, random_seed=42)

    assert len(employees) == 300
    assert employees["employee_code"].is_unique
    assert employees["employee_name"].str.casefold().is_unique
    assert {
        "Engineering",
        "Product Management",
        "Finance",
        "Operations",
        "Customer Support",
    }.issubset(set(employees["department"]))
