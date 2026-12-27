Unicode True
!include MUI2.nsh
!include LogicLib.nsh
!include FileFunc.nsh
!include x64.nsh

Name "NotchShare"
OutFile "NotchShareDesktop.exe"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\NotchShare Desktop"
SetCompressor /FINAL zlib
ShowInstDetails nevershow
ShowUninstDetails nevershow
Icon "notchshare.ico"
UninstallIcon "notchshare.ico"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=1033 "ProductName" "NotchShare"
VIAddVersionKey /LANG=1033 "CompanyName" "NotchShare contributors"
VIAddVersionKey /LANG=1033 "LegalCopyright" "NotchShare contributors, JNTMTMTM and pyisland.com"
VIAddVersionKey /LANG=1033 "FileDescription" "NotchShare Desktop"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"

VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"

!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION RunNotchShare
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "LICENSE.txt"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "TradChinese"
!insertmacro MUI_LANGUAGE "Japanese"
Var Dry
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\NotchShareDesktop"

Function RunNotchShare
  Exec '"$INSTDIR\runtime\electron.exe" "$INSTDIR\updater\desktop.cjs" --install-root "$INSTDIR"'
FunctionEnd

LangString RequiresX64 ${LANG_ENGLISH} "NotchShare requires 64-bit Windows."
LangString RequiresX64 ${LANG_SIMPCHINESE} "NotchShare 需要 64 位 Windows。"
LangString RequiresX64 ${LANG_TRADCHINESE} "NotchShare 需要 64 位元 Windows。"
LangString RequiresX64 ${LANG_JAPANESE} "NotchShare には 64 ビット版 Windows が必要です。"
LangString DestinationUsed ${LANG_ENGLISH} "The installation directory is in use. Your files have been left in place."
LangString DestinationUsed ${LANG_SIMPCHINESE} "安装目录已被占用。原有文件未改动。"
LangString DestinationUsed ${LANG_TRADCHINESE} "安裝目錄已被佔用。原有檔案未變動。"
LangString DestinationUsed ${LANG_JAPANESE} "インストール先は使用中です。元のファイルは変更されていません。"
LangString Invitation ${LANG_ENGLISH} "NotchShare website invitation"
LangString Invitation ${LANG_SIMPCHINESE} "NotchShare 网站邀请"
LangString Invitation ${LANG_TRADCHINESE} "NotchShare 網站邀請"
LangString Invitation ${LANG_JAPANESE} "NotchShare サイト招待"

; Choose the Windows display language, independently of regional date/number formats.
!macro UseDisplayLanguage
  System::Call 'kernel32::GetUserDefaultUILanguage() i .r0'
  StrCpy $LANGUAGE ${LANG_ENGLISH}
  IntOp $1 $0 & 1023
  ${If} $1 == 4
    ${If} $0 == 1028
    ${OrIf} $0 == 3076
    ${OrIf} $0 == 5124
    ${OrIf} $0 == 31748
      StrCpy $LANGUAGE ${LANG_TRADCHINESE}
    ${Else}
      StrCpy $LANGUAGE ${LANG_SIMPCHINESE}
    ${EndIf}
  ${ElseIf} $1 == 17
    StrCpy $LANGUAGE ${LANG_JAPANESE}
  ${EndIf}
!macroend

Function un.onInit
  !insertmacro UseDisplayLanguage
FunctionEnd

Function .onInit
  !insertmacro UseDisplayLanguage
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "$(RequiresX64)" /SD IDOK
    Abort
  ${EndIf}
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} "$R0" "/VERIFY" $R1
  ${IfNot} ${Errors}
    StrCpy $Dry "yes"
  ${Else}
    StrCmp "$INSTDIR" "$LOCALAPPDATA\Programs\NotchShare Desktop" +2
    Abort
  ${EndIf}
FunctionEnd

Section "NotchShare"
  SetShellVarContext current
  IfFileExists "$INSTDIR\.notchshare-desktop" install
  IfFileExists "$INSTDIR\*.*" refuse install
  refuse:
    MessageBox MB_ICONSTOP "$(DestinationUsed)" /SD IDOK
    Abort
  install:
  SetOutPath "$INSTDIR"
  File "notchshare.ico"
  File "LICENSE.txt"
  FileOpen $0 "$INSTDIR\.notchshare-desktop" w
  FileWrite $0 "NotchShare-Desktop-1"
  FileClose $0
  SetOutPath "$INSTDIR\runtime"
  File /r "runtime\*.*"
  SetOutPath "$INSTDIR\updater"
  File /r "updater\*.*"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ${If} $Dry != "yes"
    CreateShortcut "$SMPROGRAMS\NotchShare Desktop.lnk" "$INSTDIR\runtime\electron.exe" '"$INSTDIR\updater\desktop.cjs" --install-root "$INSTDIR"' "$INSTDIR\notchshare.ico"
    CreateShortcut "$DESKTOP\NotchShare Desktop.lnk" "$INSTDIR\runtime\electron.exe" '"$INSTDIR\updater\desktop.cjs" --install-root "$INSTDIR"' "$INSTDIR\notchshare.ico"
    WriteRegStr HKCU "${REGKEY}" "DisplayName" "NotchShare"
    WriteRegStr HKCU "${REGKEY}" "DisplayVersion" "${VERSION}"
    WriteRegStr HKCU "${REGKEY}" "DisplayIcon" "$INSTDIR\notchshare.ico"
    WriteRegStr HKCU "${REGKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegStr HKCU "${REGKEY}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${REGKEY}" "Publisher" "NotchShare contributors"
    WriteRegStr HKCU "${REGKEY}" "URLInfoAbout" "https://github.com/WuLan-creator/NotchShare-OSS"
    WriteRegDWORD HKCU "${REGKEY}" "NoModify" 1
    WriteRegDWORD HKCU "${REGKEY}" "NoRepair" 1
    ReadRegStr $1 HKCR ".notchshare" ""
    ${If} $1 == ""
      WriteRegStr HKCU "Software\Classes\.notchshare" "" "NotchShare.Desktop.Connect"
    ${EndIf}
    WriteRegStr HKCU "Software\Classes\.notchshare\OpenWithProgids" "NotchShare.Desktop.Connect" ""
    WriteRegStr HKCU "Software\Classes\NotchShare.Desktop.Connect" "" "$(Invitation)"
    WriteRegStr HKCU "Software\Classes\NotchShare.Desktop.Connect\DefaultIcon" "" "$INSTDIR\notchshare.ico"
    WriteRegStr HKCU "Software\Classes\NotchShare.Desktop.Connect\shell\open\command" "" '"$INSTDIR\runtime\electron.exe" "$INSTDIR\updater\desktop.cjs" --install-root "$INSTDIR" "%1"'
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${EndIf}
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  ReadRegStr $0 HKCU "${REGKEY}" "InstallLocation"
  StrCmp "$0" "$INSTDIR" 0 abort
  StrCmp "$INSTDIR" "$LOCALAPPDATA\Programs\NotchShare Desktop" 0 abort
  FileOpen $1 "$INSTDIR\.notchshare-desktop" r
  IfErrors abort
  FileRead $1 $0
  FileClose $1
  StrCmp $0 "NotchShare-Desktop-1" 0 abort
  Delete "$SMPROGRAMS\NotchShare Desktop.lnk"
  Delete "$DESKTOP\NotchShare Desktop.lnk"
  ReadRegStr $0 HKCU "Software\Classes\.notchshare" ""
  ${If} $0 == "NotchShare.Desktop.Connect"
    DeleteRegValue HKCU "Software\Classes\.notchshare" ""
  ${EndIf}
  DeleteRegValue HKCU "Software\Classes\.notchshare\OpenWithProgids" "NotchShare.Desktop.Connect"
  DeleteRegKey /ifempty HKCU "Software\Classes\.notchshare\OpenWithProgids"
  DeleteRegKey /ifempty HKCU "Software\Classes\.notchshare"
  DeleteRegKey HKCU "Software\Classes\NotchShare.Desktop.Connect"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "NotchShareDesktop"
  DeleteRegKey HKCU "${REGKEY}"
  RMDir /r "$INSTDIR\updater"
  RMDir /r "$INSTDIR\runtime"
  RMDir /r "$INSTDIR\releases"
  Delete "$INSTDIR\current.json"
  Delete "$INSTDIR\public-channel.json"
  Delete "$INSTDIR\release-info.json"
  Delete "$INSTDIR\last-update.json"
  Delete "$INSTDIR\launch.log"
  Delete "$INSTDIR\release-public.pem"
  Delete "$INSTDIR\notchshare.ico"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\.notchshare-desktop"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  Goto end
  abort:
    Abort
  end:
SectionEnd
