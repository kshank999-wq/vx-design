; VX Design installer (Inno Setup 6). Built by packaging/build.py, which passes AppVersion, SourceDir, OutputDir and
; IconFile.
;
; - Installs for the current Windows user only, so it never asks for an administrator: files go to
;   %LOCALAPPDATA%\Programs\VX Design. Settings, the computer's connection and logs live in %LOCALAPPDATA%\VX Design.
; - Starts VX Design at sign-in (an option on the first install; the app has the same switch).
; - Updates: the app runs this installer with /VERYSILENT /RELAUNCH after it has quit; the installer waits for it to
;   be gone, replaces the files and starts the new version.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\dist\VXDesign"
#endif
#ifndef OutputDir
  #define OutputDir "..\dist"
#endif
#ifndef IconFile
  #define IconFile "..\build\vxdesign.ico"
#endif

[Setup]
AppId={{CFD4A91A-8F85-4F83-9A74-F47C367A71E4}
AppName=VX Design
AppVersion={#AppVersion}
AppVerName=VX Design {#AppVersion}
AppPublisher=VX Design
AppPublisherURL=https://vx-design.com
AppSupportURL=https://vx-design.com
AppUpdatesURL=https://vx-design.com/download
VersionInfoVersion={#AppVersion}
VersionInfoProductName=VX Design
VersionInfoDescription=VX Design Setup
PrivilegesRequired=lowest
DefaultDirName={autopf}\VX Design
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableWelcomePage=no
WizardStyle=modern
SetupIconFile={#IconFile}
UninstallDisplayIcon={app}\VXDesign.exe
UninstallDisplayName=VX Design
OutputDir={#OutputDir}
OutputBaseFilename=VX-Design-Setup-{#AppVersion}
Compression=lzma2/ultra64
SolidCompression=yes
LZMAUseSeparateProcess=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
SetupMutex=VXDesignSetup
CloseApplications=force
RestartApplications=no

[Messages]
WelcomeLabel2=This installs VX Design [name/ver] on this computer.%n%nVX Design runs your projects' design steps here. After installing, you connect it to your account in your browser: no keys or settings to enter. No administrator access is needed.
FinishedLabel=VX Design is installed. It opens next, so you can connect this computer to your account.

[Tasks]
Name: "autostart"; Description: "Start VX Design when I sign in to Windows (recommended)"
Name: "desktopicon"; Description: "Add a shortcut to the desktop"; Flags: unchecked

[InstallDelete]
; Remove the previous version's libraries and worker so nothing stale is left behind.
Type: filesandordirs; Name: "{app}\_internal"
Type: filesandordirs; Name: "{app}\runtime"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\VX Design"; Filename: "{app}\VXDesign.exe"
Name: "{autodesktop}\VX Design"; Filename: "{app}\VXDesign.exe"; Tasks: desktopicon

[Registry]
; Not during a silent update, so the app's own "start when I sign in" switch is respected. Uninstalling removes it
; (and the [Code] below removes it too if the app's switch added it later).
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "VX Design"; ValueData: """{app}\VXDesign.exe"" --background"; Flags: uninsdeletevalue; Tasks: autostart; Check: not UpdateMode

[Run]
Filename: "{app}\VXDesign.exe"; Description: "Open VX Design now"; Flags: nowait postinstall skipifsilent
Filename: "{app}\VXDesign.exe"; Parameters: "--after-update"; Flags: nowait; Check: UpdateMode

[UninstallRun]
Filename: "{app}\VXDesign.exe"; Parameters: "--quit"; Flags: runhidden waituntilterminated; RunOnceId: "QuitApp"
Filename: "{sys}\taskkill.exe"; Parameters: "/F /T /IM VXDesign.exe"; Flags: runhidden waituntilterminated; RunOnceId: "KillApp"

[Code]
const
  AppMutex = 'VXDesignDesktopApp';
  RunKey = 'Software\Microsoft\Windows\CurrentVersion\Run';

// The app started this installer to update itself.
function UpdateMode: Boolean;
begin
  Result := WizardSilent and (Pos('/RELAUNCH', Uppercase(GetCmdTail)) > 0);
end;

function WaitForAppToQuit(Seconds: Integer): Boolean;
var
  I: Integer;
begin
  for I := 1 to Seconds * 2 do
  begin
    if not CheckForMutexes(AppMutex) then
    begin
      Result := True;
      exit;
    end;
    Sleep(500);
  end;
  Result := not CheckForMutexes(AppMutex);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Result := '';
  if not CheckForMutexes(AppMutex) then
    exit;
  // A running copy: ask it to quit (an update has already quit, so this is for installing over a running app).
  if (not UpdateMode) and FileExists(ExpandConstant('{app}\VXDesign.exe')) then
    Exec(ExpandConstant('{app}\VXDesign.exe'), '--quit', '', SW_HIDE, ewWaitUntilTerminated, Code);
  if not WaitForAppToQuit(90) then
    Result := 'VX Design is still running. Quit it from its icon in the taskbar tray (right-click, Quit VX Design), then run Setup again.';
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
  begin
    RegDeleteValue(HKEY_CURRENT_USER, RunKey, 'VX Design');
    if (not UninstallSilent) and DirExists(ExpandConstant('{localappdata}\VX Design')) then
      if MsgBox('Also remove this computer''s connection to your VX Design account, its settings and logs?' + #13#10 + #13#10 +
                'Your projects on vx-design.com are not touched either way.', mbConfirmation, MB_YESNO) = IDYES then
        DelTree(ExpandConstant('{localappdata}\VX Design'), True, True, True);
  end;
end;
