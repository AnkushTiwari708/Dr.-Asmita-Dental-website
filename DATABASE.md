# MySQL setup

The app requires MySQL 8 and creates its tables on startup. Create the database
and a dedicated app user in MySQL Workbench or the MySQL command line:

```sql
CREATE DATABASE IF NOT EXISTS dr_asmita_clinic
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'clinic_app'@'127.0.0.1' IDENTIFIED BY 'choose-a-strong-password';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, INDEX, REFERENCES
  ON dr_asmita_clinic.* TO 'clinic_app'@'127.0.0.1';
```

In PowerShell, copy the example settings and edit `.env` with the MySQL account
you created:

```powershell
Copy-Item .env.example .env
```

Then start the site:

```powershell
npm.cmd install
npm.cmd start
```

The local MySQL service on this computer is configured for port `3307`. The app
needs MySQL listening on the configured host and port. Set `MYSQL_HOST`,
`MYSQL_PORT`, `MYSQL_DATABASE`, `MYSQL_USER`, and `MYSQL_PASSWORD` in `.env` if
your settings differ. Do not commit `.env`. On first startup, use the generated
one-time setup key from the server output at `/admin` to create the clinic admin.

The old SQLite database was empty when the app was switched to MySQL; no records
needed migration.
