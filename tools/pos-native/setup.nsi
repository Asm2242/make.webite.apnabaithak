Unicode True
Name "ASMs POS Desktop"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\ASMs POS Desktop"
InstallDirRegKey HKCU "Software\ASM Technologies\ASMs POS Desktop" "InstallPath"
RequestExecutionLevel user
!ifdef TRAINING_DIR
  SetCompressor zlib
!else
  SetCompressor /SOLID lzma
!endif
BrandingText "ASM Technologies"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "ASMs POS Desktop"
VIAddVersionKey "FileDescription" "ASMs POS Desktop Setup"
VIAddVersionKey "FileVersion" "${VERSION}.0"
VIAddVersionKey "CompanyName" "ASM Technologies"
VIAddVersionKey "LegalCopyright" "ASM Technologies"

!include "MUI2.nsh"
!include "x64.nsh"
!define MUI_ICON "${POS_ICON}"
!define MUI_UNICON "${POS_ICON}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\ASMs POS Desktop.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open ASMs POS Desktop"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "ASMs POS Desktop requires 64-bit Windows."
    Abort
  ${EndIf}
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "/oname=pos-connectivity.exe" "${APP}"
connect:
  ClearErrors
  ExecWait '"$PLUGINSDIR\pos-connectivity.exe" --check-install-connectivity' $0
  IfErrors offline
  StrCmp $0 "0" online
offline:
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "ASMs POS setup needs internet access to reach its activation service. Connect and choose Retry." /SD IDCANCEL IDRETRY connect
  SetErrorLevel 1
  Abort
online:
FunctionEnd

Section "Install"
  SetOutPath "$INSTDIR"
  File "/oname=ASMs POS Desktop.exe" "${APP}"
  File "/oname=Third-party licenses.txt" "${LICENSES}"
!ifdef TRAINING_DIR
  SetOutPath "$INSTDIR\Training"
  SetCompress off
  File "${TRAINING_DIR}/01-getting-started.mp4"
  File "${TRAINING_DIR}/02-first-bill.mp4"
  File "${TRAINING_DIR}/03-manage-the-counter.mp4"
  SetCompress auto
  SetOutPath "$INSTDIR"
!endif
  CreateShortcut "$DESKTOP\ASMs POS Desktop.lnk" "$INSTDIR\ASMs POS Desktop.exe"
  CreateShortcut "$SMPROGRAMS\ASMs POS Desktop.lnk" "$INSTDIR\ASMs POS Desktop.exe"
  WriteUninstaller "$INSTDIR\Uninstall ASMs POS Desktop.exe"
  WriteRegStr HKCU "Software\ASM Technologies\ASMs POS Desktop" "InstallPath" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS Desktop" "DisplayName" "ASMs POS Desktop"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS Desktop" "Publisher" "ASM Technologies"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS Desktop" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS Desktop" "DisplayIcon" "$INSTDIR\ASMs POS Desktop.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS Desktop" "UninstallString" '"$INSTDIR\Uninstall ASMs POS Desktop.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS Desktop" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS Desktop" "NoRepair" 1
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\ASMs POS Desktop.lnk"
  Delete "$SMPROGRAMS\ASMs POS Desktop.lnk"
  Delete "$INSTDIR\ASMs POS Desktop.exe"
  Delete "$INSTDIR\Third-party licenses.txt"
  Delete "$INSTDIR\Training\01-getting-started.mp4"
  Delete "$INSTDIR\Training\02-first-bill.mp4"
  Delete "$INSTDIR\Training\03-manage-the-counter.mp4"
  RMDir "$INSTDIR\Training"
  Delete "$INSTDIR\Uninstall ASMs POS Desktop.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\ASM Technologies\ASMs POS Desktop"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS Desktop"
SectionEnd
