Unicode True
Name "ASMs POS Desktop"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\ASMs POS Desktop"
InstallDirRegKey HKCU "Software\ASM Technologies\ASMs POS Desktop" "InstallPath"
RequestExecutionLevel user
SetCompressor /SOLID lzma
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
FunctionEnd

Section "Install"
  SetOutPath "$INSTDIR"
  File "/oname=ASMs POS Desktop.exe" "${APP}"
  File "/oname=Third-party licenses.txt" "${LICENSES}"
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
  Delete "$INSTDIR\Uninstall ASMs POS Desktop.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\ASM Technologies\ASMs POS Desktop"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS Desktop"
SectionEnd
