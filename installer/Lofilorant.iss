; Lofilorant installer (Inno Setup 6). Built by installer\build.ps1, which passes AppVersion and the staged files.
#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId=Lofilorant
AppName=Lofilorant
AppVersion={#AppVersion}
AppVerName=Lofilorant {#AppVersion}
AppPublisher=SONG Labs
AppPublisherURL=https://github.com/fullstackjefsong/lofilorant
AppSupportURL=https://github.com/fullstackjefsong/lofilorant/issues
VersionInfoVersion={#AppVersion}
VersionInfoProductName=Lofilorant
VersionInfoCompany=SONG Labs
VersionInfoDescription=Lofilorant Setup
; Per-user install, no admin prompt: %LOCALAPPDATA%\Programs\Lofilorant (same folder as earlier versions).
PrivilegesRequired=lowest
DefaultDirName={autopf}\Lofilorant
DisableProgramGroupPage=yes
DisableDirPage=auto
WizardStyle=modern
SetupIconFile=..\release\obj\lofilorant.ico
UninstallDisplayIcon={app}\Lofilorant.exe
OutputDir=..\release
OutputBaseFilename=Lofilorant-Setup
Compression=lzma2/max
SolidCompression=yes
ArchitecturesInstallIn64BitMode=x64compatible

[Tasks]
Name: desktopicon; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"

[Files]
Source: "..\release\app\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
; Old game files from a previous version (asset names are content-hashed).
Type: filesandordirs; Name: "{app}\web"

[Registry]
; Remove the Apps & features entry written by the pre-1.0.4 custom installer.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Uninstall\Lofilorant"; ValueType: none; Flags: deletekey

[Icons]
Name: "{userprograms}\Lofilorant"; Filename: "{app}\Lofilorant.exe"; Comment: "Play Lofilorant"
Name: "{userdesktop}\Lofilorant"; Filename: "{app}\Lofilorant.exe"; Comment: "Play Lofilorant"; Tasks: desktopicon

[Run]
Filename: "{app}\Lofilorant.exe"; Description: "Play Lofilorant"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}\AppProfile"
Type: filesandordirs; Name: "{app}\web"
Type: dirifempty; Name: "{app}"

[Code]
function OpenEvent(Access: Cardinal; Inherit: Boolean; Name: String): THandle; external 'OpenEventW@kernel32.dll stdcall';
function SetEvent(Handle: THandle): Boolean; external 'SetEvent@kernel32.dll stdcall';
function CloseHandle(Handle: THandle): Boolean; external 'CloseHandle@kernel32.dll stdcall';

{ Signals a running Lofilorant (any version) to quit so its files can be replaced or removed. }
procedure StopLofilorant;
var
  H: THandle;
  I: Integer;
begin
  H := OpenEvent($0002, False, 'Local\Lofilorant-Quit');
  if H <> 0 then
  begin
    SetEvent(H);
    CloseHandle(H);
  end;
  I := 0;
  while CheckForMutexes('Local\Lofilorant-Play') and (I < 50) do
  begin
    Sleep(100);
    I := I + 1;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopLofilorant;
  Result := '';
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then StopLofilorant;
end;
