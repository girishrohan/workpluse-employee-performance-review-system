const sqlite3 = require('sqlite3');
const db = new sqlite3.Database('data/workpulse.db');

db.all("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'workpulse_%'", (err, rows) => {
  if (err) {
    console.error('Error:', err);
  } else {
    console.log('workpulse_* tables:', rows.map(r => r.name).join(', '));
  }
  db.close();
});

// Check for specific UI-expected columns
console.log('\nChecking employees for UI columns...');
db.all("PRAGMA table_info(employees)", (err, rows) => {
  if (!err) {
    const names = rows.map(r => r.name);
    console.log('Has id:', names.includes('id'));
    console.log('Has employee_code:', names.includes('employee_code'));
    console.log('Has full_name:', names.includes('full_name'));
    console.log('Has email:', names.includes('email'));
    console.log('Has job_title:', names.includes('job_title'));
    console.log('Has hire_date:', names.includes('hire_date'));
  }
});