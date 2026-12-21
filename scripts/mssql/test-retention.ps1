# Run only the retention selection predicates against fabricated rows.
$ErrorActionPreference='Stop'
$text=Get-Content -Raw -LiteralPath "$PSScriptRoot\retain-local.sql"
function Section([string]$start,[string]$stop){
  $i=$text.IndexOf($start)
  $j=$text.IndexOf($stop,$i)
  if($i -lt 0 -or $j -le $i){throw 'Retention script changed. Review this test.'}
  return $text.Substring($i,$j-$i)
}
$sql=@"
SET NOCOUNT ON;
DECLARE @cut datetime='20260131',@oldest datetime;
$(Section 'DECLARE @files TABLE' 'INSERT @files')
INSERT @files(path,kind,started,finished) VALUES
 ('old-full','D','20260101','20260101'),
 ('old-log','L','20260102','20260102'),
 ('anchor','D','20260129','20260129'),
 ('bridge-log','L','20260130','20260130'),
 ('first','D','20260201','20260201'),
 ('latest','D','20260202','20260202'),
 ('recent-log','L','20260203','20260203');
$(Section 'UPDATE @files SET keep' 'DECLARE verifyFiles')
$(Section 'SELECT @oldest=' 'SELECT kind,COUNT')
IF @oldest<>'20260129' OR (SELECT COUNT(*) FROM @files WHERE keep=1)<>3
 THROW 51000,'Expected anchor and two newest full backups.',1;
IF EXISTS(SELECT path FROM @files WHERE finished<@oldest AND keep=0 AND path NOT IN ('old-full','old-log'))
 OR (SELECT COUNT(*) FROM @files WHERE finished<@oldest AND keep=0)<>2
 THROW 51000,'Unexpected expiry set.',1;
UPDATE @files SET keep=0;
SET @cut='20260401';
$(Section 'UPDATE @files SET keep' 'DECLARE verifyFiles')
$(Section 'SELECT @oldest=' 'SELECT kind,COUNT')
IF @oldest<>'20260201' OR (SELECT COUNT(*) FROM @files WHERE keep=1)<>2
 THROW 51000,'Two newest full backups must survive even after 30 days.',1;
PRINT 'Retention window, log bridge and minimum full backup count passed.';
"@
if($sql -match 'xp_delete|RESTORE|EXEC '){throw 'Expected table-variable simulation only.'}
$sql | & sqlcmd -S localhost -d InAttend -E -C -b -x
if($LASTEXITCODE){throw 'Retention simulation failed.'}
