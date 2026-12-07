Unicode True
Name "ASMs POS"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\ASMs POS"
InstallDirRegKey HKCU "Software\ASMs POS" "InstallPath"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "ASM Technologies"
VIProductVersion "2.0.0.0"
VIAddVersionKey "ProductName" "ASMs POS"
VIAddVersionKey "FileDescription" "ASMs POS Windows Setup"
VIAddVersionKey "FileVersion" "2.0.0.0"
VIAddVersionKey "CompanyName" "ASM Technologies"
VIAddVersionKey "LegalCopyright" "ASM Technologies"

!include "MUI2.nsh"
!include "x64.nsh"
!define MUI_ICON "${POS_ICON}"
!define MUI_UNICON "${POS_ICON}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\ASMs POS.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open ASMs POS"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "ASMs POS requires 64-bit Windows."
    Abort
  ${EndIf}
FunctionEnd

Section "Install"
  SetOutPath "$INSTDIR"
  ${If} ${IsNativeARM64}
    File "/oname=ASMs POS.exe" "${APP_ARM64}"
  ${Else}
    File "/oname=ASMs POS.exe" "${APP_X64}"
  ${EndIf}
  File /oname=Go-runtime-license.txt "${GO_LICENSE}"
  CreateShortcut "$DESKTOP\ASMs POS.lnk" "$INSTDIR\ASMs POS.exe"
  CreateShortcut "$SMPROGRAMS\ASMs POS.lnk" "$INSTDIR\ASMs POS.exe"
  WriteUninstaller "$INSTDIR\Uninstall ASMs POS.exe"
  WriteRegStr HKCU "Software\ASMs POS" "InstallPath" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS" "DisplayName" "ASMs POS"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS" "Publisher" "ASM Technologies"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS" "DisplayVersion" "2.0.0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS" "DisplayIcon" "$INSTDIR\ASMs POS.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS" "UninstallString" '"$INSTDIR\Uninstall ASMs POS.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS" "NoRepair" 1
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\ASMs POS.lnk"
  Delete "$SMPROGRAMS\ASMs POS.lnk"
  Delete "$INSTDIR\ASMs POS.exe"
  Delete "$INSTDIR\Go-runtime-license.txt"
  Delete "$INSTDIR\Uninstall ASMs POS.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\ASMs POS"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\ASMs POS"
SectionEnd
