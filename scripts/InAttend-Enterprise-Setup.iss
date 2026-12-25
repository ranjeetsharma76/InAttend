; InAttend Enterprise — Inno Setup Installer Script (mirrors AssetPlus-Enterprise-Setup.iss)
; Compile with: ISCC.exe scripts\InAttend-Enterprise-Setup.iss

#define MyAppName "InAttend Enterprise"
#define MyAppShortName "InAttend"
#define MyAppVersion "0.1.0"
#define MyAppPublisher "InAttend"

[Setup]
AppId={{9A4E2C1B-6D7F-4A8E-9C3B-2F1E0D4A5B6C}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\InAttend
DefaultGroupName={#MyAppShortName}
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=admin
OutputDir=..\dist
OutputBaseFilename=InAttend-Setup-{#MyAppVersion}
SetupIconFile=..\public\favicon.ico
Compression=lzma2/fast
SolidCompression=yes
Uninstallable=yes

[Files]
Source: "..\dist\*"; DestDir: "{app}\dist"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\server\*"; DestDir: "{app}\server"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\shared\*"; DestDir: "{app}\shared"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\scripts\*"; DestDir: "{app}\scripts"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\migrations\*"; DestDir: "{app}\migrations"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\package.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\package-lock.json"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\InAttend Web Console"; Filename: "http://localhost:3000"; IconFilename: "{app}\dist\favicon.ico"
Name: "{group}\Uninstall InAttend"; Filename: "{uninstallexe}"

[Run]
; Registers passwordless virtual service account NT SERVICE\InAttend and protects .env.mssql ACLs
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\windows\install-service.ps1"" -Mode Install"; Flags: waituntilterminated runhidden; StatusMsg: "Registering InAttend Windows Service (NT SERVICE\InAttend)..."
Filename: "http://localhost:3000"; Flags: nowait postinstall shellexec skipifsilent; Description: "Open InAttend Setup Wizard in browser"
