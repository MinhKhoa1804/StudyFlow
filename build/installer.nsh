; Tùy chỉnh bộ cài StudyFlow (electron-builder NSIS)

!macro customInit
  ; Cài app vào ổ D (ổ C gần đầy) nếu máy có ổ D.
  ; Bản cài cũ ở ổ C sẽ được bộ cài tự gỡ trước khi cài bản mới.
  IfFileExists "D:\*.*" 0 +2
    StrCpy $INSTDIR "D:\StudyFlow\App"
!macroend

!macro customInstall
  ; Không giữ lại bản sao bộ cài (~85 MB) trong %LOCALAPPDATA% trên ổ C
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  RMDir "$LOCALAPPDATA\studyflow-mvp-updater"
!macroend
