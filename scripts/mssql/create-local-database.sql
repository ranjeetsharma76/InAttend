-- InAttend: create an empty SQL Server database and application login for a
-- single-organization (standalone) install. Run ONCE as a SQL Server administrator.
--
-- Command line (Windows authentication as an administrator; -C trusts the local
-- self-signed certificate):
--   sqlcmd -S localhost -E -C -b -i scripts\mssql\create-local-database.sql ^
--     -v DatabaseName="InAttend" AppLogin="inattend_app" AppPassword="<strong password>"
--   (for SQL Server Express use -S localhost\SQLEXPRESS)
--
-- SQL Server Management Studio: choose Query > SQLCMD Mode, remove the leading
-- "-- " from the three :setvar lines below, fill in your values, then execute.
-- (Leave them commented when using sqlcmd -v: :setvar would override -v.)
-- :setvar DatabaseName "InAttend"
-- :setvar AppLogin "inattend_app"
-- :setvar AppPassword "<strong password>"
--
-- Do not use a single quote (') in the password. The script refuses to touch an
-- existing database and creates no tables: "npm run migrate:mssql" creates the schema.

:on error exit

SET NOCOUNT ON;

-- The proposed single db_owner runtime violates the required production
-- isolation and least-privilege contract. Keep this path closed for review.
THROW 51000, 'Standalone database provisioning is paused pending least-privilege and tenant-isolation review.', 1;
GO

IF CONVERT(INT, SERVERPROPERTY('ProductMajorVersion')) < 14
  RAISERROR(N'SQL Server 2017 or newer is required (SQL Server 2022 recommended).', 16, 1);

IF CONVERT(INT, SERVERPROPERTY('IsIntegratedSecurityOnly')) = 1
  RAISERROR(N'This SQL Server accepts Windows logins only. InAttend connects with a SQL Server login: enable "SQL Server and Windows Authentication mode" (SSMS > Server Properties > Security), restart the SQL Server service, then run this script again.', 16, 1);

IF DB_ID(N'$(DatabaseName)') IS NOT NULL
  RAISERROR(N'Database $(DatabaseName) already exists. This script never modifies an existing database; choose another name or drop it yourself first.', 16, 1);

IF LEN(N'$(AppPassword)') < 12 OR N'$(AppPassword)' = N'<strong password>'
  RAISERROR(N'Set AppPassword to your own strong password of at least 12 characters.', 16, 1);
GO

CREATE DATABASE [$(DatabaseName)];
GO

-- SIMPLE recovery keeps the transaction log small without log backups. Switch to
-- FULL only together with scheduled log backups (see docs/SQL_SERVER_LOCAL_INSTALL.md).
ALTER DATABASE [$(DatabaseName)] SET RECOVERY SIMPLE;
GO

IF SUSER_ID(N'$(AppLogin)') IS NULL
  CREATE LOGIN [$(AppLogin)] WITH PASSWORD = N'$(AppPassword)', CHECK_POLICY = ON, DEFAULT_DATABASE = [$(DatabaseName)];
ELSE
  PRINT N'Login $(AppLogin) already exists; its password was NOT changed.';
GO

USE [$(DatabaseName)];
GO

CREATE USER [$(AppLogin)] FOR LOGIN [$(AppLogin)];
-- The migrations create signed procedures, certificates and DENY rules, which need
-- db_owner. This is the same role used for the verified migration identity.
ALTER ROLE db_owner ADD MEMBER [$(AppLogin)];
GO

SELECT
  DB_NAME() AS database_name,
  N'$(AppLogin)' AS app_login,
  CONVERT(NVARCHAR(128), SERVERPROPERTY('ProductVersion')) AS sql_server_version,
  (SELECT compatibility_level FROM sys.databases WHERE database_id = DB_ID()) AS compatibility_level,
  (SELECT collation_name FROM sys.databases WHERE database_id = DB_ID()) AS collation_name;
PRINT N'Done. Next: copy scripts\mssql\env.mssql.template to .env.mssql, fill in the connection string, then run "npm run migrate:mssql".';
GO
