const sqlite3 = require('sqlite3');
const db = new sqlite3.Database('data/workpulse.db');

db.all("PRAGMA table_info(users)", (err, rows) => {
  if (err) {
    console.error('Error:', err);
  } else {
    console.log('Users table columns:');
    rows.forEach(r => console.log(`  ${r.name}: ${r.type} ${r.notnull ? 'NOT NULL' : ''} ${r.dflt_value ? 'DEFAULT ' + r.dflt_value : ''}`));
  }
  db.close();
});

// Also check employees and other tables
console.log('\nChecking other tables...');
['employees', 'performance_periods', 'assessments'].forEach(table => {
  db.all(`PRAGMA table_info(${table})`, (err, rows) => {
    if (!err) {
      console.log(`\n${table} table columns:`);
      rows.forEach(r => console.log(`  ${r.name}: ${r.type}`));
    }
  });
});