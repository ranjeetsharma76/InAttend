param([Parameter(Mandatory=$true)][ValidateSet('inspect','create','remove')][string]$Operation)
$ErrorActionPreference='Stop'
try {
 [Console]::InputEncoding=New-Object Text.UTF8Encoding($false)
 [Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
 $inputText=[Console]::In.ReadToEnd()
 if($inputText.Length -gt 16384){throw 'Invalid input.'}
 $d=$inputText | ConvertFrom-Json
 if(!$d.server -or $d.server.Length -gt 255 -or $d.database -cnotmatch '\A[A-Za-z0-9_.-]{1,128}\z' -or $d.instance -cnotmatch '\A[A-Za-z0-9_$-]{0,64}\z' -or [int]$d.port -lt 1 -or [int]$d.port -gt 65535 -or $d.encrypt -isnot [bool] -or $d.trustServerCertificate -isnot [bool]){throw 'Invalid target.'}
 $builder=New-Object Data.SqlClient.SqlConnectionStringBuilder
 $builder['Data Source']=if($d.instance){"$($d.server)\$($d.instance)"}else{"$($d.server),$($d.port)"}
 $builder['Initial Catalog']='master';$builder['Integrated Security']=$true;$builder['Encrypt']=$d.encrypt;$builder['TrustServerCertificate']=$d.trustServerCertificate;$builder['Connect Timeout']=8;$builder['Pooling']=$false
 $connection=New-Object Data.SqlClient.SqlConnection($builder.ConnectionString)
 try {
  $connection.Open();$command=$connection.CreateCommand();$command.CommandTimeout=30
  $command.CommandText="SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) AS server_name,CONVERT(varchar(256),SUSER_SID(ORIGINAL_LOGIN()),1) AS operator_sid,IS_SRVROLEMEMBER(N'sysadmin') AS is_sysadmin,CONVERT(int,SERVERPROPERTY('IsIntegratedSecurityOnly')) AS windows_only,DB_ID(@db) AS database_id"
  [void]$command.Parameters.Add('@db',[Data.SqlDbType]::NVarChar,128);$command.Parameters['@db'].Value=[string]$d.database
  $reader=$command.ExecuteReader();try{if(!$reader.Read()){throw 'SQL preflight failed.'};$serverName=[string]$reader['server_name'];$operatorSid=[string]$reader['operator_sid'];$isAdmin=[int]$reader['is_sysadmin'];$windowsOnly=[int]$reader['windows_only'];$databaseExists=$reader['database_id'] -ne [DBNull]::Value}finally{$reader.Close()}
  if(!$serverName -or $operatorSid -notmatch '^0x[0-9a-fA-F]+$' -or $isAdmin -ne 1){throw 'A Windows SQL Server administrator is required.'}
  if($Operation -eq 'inspect'){
   if($databaseExists -or $windowsOnly -ne 0){throw 'A new database and mixed SQL authentication are required.'}
   [Console]::Out.Write((@{serverName=$serverName;operatorSid=$operatorSid}|ConvertTo-Json -Compress));exit 0
  }
  if($d.login -cnotmatch '\Ainattend_setup_[0-9a-f]{32}\z' -or $d.sid -cnotmatch '\A0x[0-9A-F]{32}\z' -or $d.serverName -cne $serverName -or $d.operatorSid -ine $operatorSid){throw 'Identity mismatch.'}
  $login=[string]$d.login;$sid=[string]$d.sid;$database=[string]$d.database
  if($Operation -eq 'create'){
   if($databaseExists -or $windowsOnly -ne 0 -or $d.password -cnotmatch '\AIa![A-Za-z0-9_-]{32}9z\z'){throw 'Invalid temporary login.'}
   $command=$connection.CreateCommand();$command.CommandTimeout=30
   $command.CommandText="IF SUSER_ID(N'$login') IS NOT NULL OR SUSER_SNAME(CONVERT(varbinary(85),'$sid',1)) IS NOT NULL OR DB_ID(N'$database') IS NOT NULL THROW 51000,'Setup target changed',1; CREATE LOGIN [$login] WITH PASSWORD=N'$($d.password)',SID=$sid,CHECK_POLICY=ON,DEFAULT_DATABASE=[master]; ALTER SERVER ROLE [dbcreator] ADD MEMBER [$login]; GRANT ALTER ANY LOGIN TO [$login]; IF SUSER_SID(N'$login')<>CONVERT(varbinary(85),'$sid',1) THROW 51000,'Setup identity mismatch',1;"
   [void]$command.ExecuteNonQuery();[Console]::Out.Write('ok');exit 0
  }
  $command=$connection.CreateCommand();$command.CommandTimeout=30
  $command.CommandText="SET NOCOUNT ON; DECLARE @sid varbinary(85)=CONVERT(varbinary(85),'$sid',1); IF SUSER_ID(N'$login') IS NULL BEGIN SELECT N'removed'; RETURN; END; IF ISNULL(SUSER_SID(N'$login'),0x)<>@sid OR EXISTS(SELECT 1 FROM sys.dm_exec_sessions WHERE security_id=@sid) OR EXISTS(SELECT 1 FROM sys.databases WHERE database_id>4 AND state_desc<>N'ONLINE') OR EXISTS(SELECT 1 FROM sys.databases WHERE owner_sid=@sid AND name<>N'$database') THROW 51000,'Temporary login cleanup preconditions changed',1; DECLARE @name sysname,@sql nvarchar(max),@found int; DECLARE c CURSOR LOCAL FAST_FORWARD FOR SELECT name FROM sys.databases WHERE database_id>4 AND name<>N'$database'; OPEN c; FETCH NEXT FROM c INTO @name; WHILE @@FETCH_STATUS=0 BEGIN SET @found=0; SET @sql=N'SELECT @found=COUNT(*) FROM '+QUOTENAME(@name)+N'.sys.database_principals WHERE sid=@sid'; EXEC sys.sp_executesql @sql,N'@sid varbinary(85),@found int OUTPUT',@sid,@found OUTPUT; IF @found<>0 THROW 51000,'Temporary login is mapped elsewhere',1; FETCH NEXT FROM c INTO @name; END; CLOSE c; DEALLOCATE c; IF DB_ID(N'$database') IS NOT NULL BEGIN SET @found=0; SET @sql=N'SELECT @found=COUNT(*) FROM [$database].sys.database_principals WHERE sid=@sid AND name<>N''dbo'''; EXEC sys.sp_executesql @sql,N'@sid varbinary(85),@found int OUTPUT',@sid,@found OUTPUT; IF @found<>0 THROW 51000,'Temporary login has an unexpected database user',1; END; IF EXISTS(SELECT 1 FROM sys.databases WHERE name=N'$database' AND owner_sid=@sid) ALTER AUTHORIZATION ON DATABASE::[$database] TO [sa]; IF EXISTS(SELECT 1 FROM sys.databases WHERE owner_sid=@sid) OR EXISTS(SELECT 1 FROM sys.dm_exec_sessions WHERE security_id=@sid) OR SUSER_SID(N'$login')<>@sid THROW 51000,'Temporary login cleanup stopped',1; DROP LOGIN [$login]; SELECT N'removed';"
  if([string]$command.ExecuteScalar() -cne 'removed'){throw 'Temporary login removal failed.'}
  [Console]::Out.Write('removed')
 } finally {$connection.Dispose()}
} catch { [Console]::Error.Write('Managed SQL setup login operation failed.');exit 1 }
