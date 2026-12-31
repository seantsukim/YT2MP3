/*
 * YT2MP3.exe: gives "Start on Windows.bat" an icon. It runs that file from its
 * own folder, in its own console window, and does nothing else.
 * Build it with launchers/build.sh.
 */
#include <windows.h>
#include <stdio.h>
#include <wchar.h>

int wmain(void) {
  static wchar_t folder[32768];
  DWORD length = GetModuleFileNameW(NULL, folder, 32768);
  wchar_t *slash = length && length < 32768 ? wcsrchr(folder, L'\\') : NULL;
  if (slash) slash[1] = L'\0';
  if (!slash || !SetCurrentDirectoryW(folder) ||
      GetFileAttributesW(L"Start on Windows.bat") == INVALID_FILE_ATTRIBUTES) {
    MessageBoxW(NULL,
      L"YT2MP3.exe has to stay in the YT2MP3 folder. If the folder is still inside a ZIP, extract it first.\n\n"
      L"For the desktop, use the YT2MP3 shortcut that appears in the folder after the first start.",
      L"YT2MP3", MB_ICONINFORMATION);
    return 1;
  }

  static wchar_t shell[MAX_PATH + 16];
  UINT n = GetSystemDirectoryW(shell, MAX_PATH);
  if (!n || n >= MAX_PATH) return 1;
  wcscat(shell, L"\\cmd.exe");
  wchar_t command[] = L"cmd.exe /d /c \"Start on Windows.bat\"";
  STARTUPINFOW startup = { .cb = sizeof startup };
  PROCESS_INFORMATION process;
  if (!CreateProcessW(shell, command, NULL, NULL, TRUE, 0, NULL, NULL, &startup, &process)) return 1;
  WaitForSingleObject(process.hProcess, INFINITE);
  DWORD code = 1;
  GetExitCodeProcess(process.hProcess, &code);
  return (int)code;
}
