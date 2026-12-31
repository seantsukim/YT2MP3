/*
 * windows.c: the source of YT2MP3.exe.
 *
 * WHY IT EXISTS. On Windows, a .bat file cannot have its own icon, but an .exe
 * can. So this tiny program only exists to have the app's picture and to run
 * "Start on Windows.bat", which does the real work. Keeping all logic in the .bat
 * means that it can be read and changed without a compiler.
 *
 * It is written in C because the result is one small file that runs on any 64-bit
 * Windows without anything else being installed.
 *
 * It is a console program on purpose: Windows opens a window for it, in which the
 * .bat then shows its progress. Closing that window stops the app.
 *
 * Names ending in W, and texts written as L"...", are the Unicode versions of
 * Windows functions, which can handle folder names in any language.
 *
 * Build it with launchers/build.sh.
 */

#include <windows.h>
#include <stdio.h>
#include <wchar.h>

/*
 * Runs the .bat file and waits for it. Returns its exit code, or 1 if it couldn't
 * start.
 */
int wmain(void) {
  /*
   * Find the folder that this .exe is in, and make it the current folder. That is
   * needed because a program can be started from anywhere.
   *
   * GetModuleFileNameW gives the full path of the .exe. If the path doesn't fit,
   * it returns the size of the buffer, which is why the length is checked. 32768
   * characters is the longest path that Windows supports. "static" keeps such a
   * big buffer off the stack.
   */
  static wchar_t folder[32768];
  DWORD length = GetModuleFileNameW(NULL, folder, 32768);
  wchar_t *slash = length && length < 32768 ? wcsrchr(folder, L'\\') : NULL;
  /*
   * Cut the text off right after the last backslash, so that only the folder is
   * left.
   */
  if (slash) slash[1] = L'\0';
  /*
   * If the .bat isn't next to us, the .exe was copied somewhere by itself, or it
   * was opened inside a ZIP. Windows then unpacks only this one file to a
   * temporary folder. Explain what to do, since it would otherwise just seem to do
   * nothing.
   */
  if (!slash || !SetCurrentDirectoryW(folder) ||
      GetFileAttributesW(L"Start on Windows.bat") == INVALID_FILE_ATTRIBUTES) {
    MessageBoxW(NULL,
      L"YT2MP3.exe has to stay in the YT2MP3 folder. If the folder is still inside a ZIP, extract it first.\n\n"
      L"For the desktop, use the YT2MP3 shortcut that appears in the folder after the first start.",
      L"YT2MP3", MB_ICONINFORMATION);
    return 1;
  }

  /*
   * Batch files are run by cmd.exe. Use the full path of the one that belongs to
   * Windows; with only the name, a different cmd.exe in our folder could be run
   * instead. The 16 extra characters leave room for the "\cmd.exe" that is added.
   */
  static wchar_t shell[MAX_PATH + 16];
  UINT n = GetSystemDirectoryW(shell, MAX_PATH);
  if (!n || n >= MAX_PATH) return 1;
  wcscat(shell, L"\\cmd.exe");
  /*
   * /c means "run this and then stop", and /d skips any commands that are set to
   * run with every cmd. The .bat is named without its folder. Folder names may
   * contain characters such as % that cmd would interpret. This has to be an array
   * and not a pointer, because CreateProcessW is allowed to modify the text.
   */
  wchar_t command[] = L"cmd.exe /d /c \"Start on Windows.bat\"";
  /*
   * The structure has to contain its own size; all other fields become zero, which
   * means "nothing special".
   */
  STARTUPINFOW startup = { .cb = sizeof startup };
  PROCESS_INFORMATION process;
  /*
   * Start it. TRUE lets it use our console window, so everything appears in one
   * place.
   */
  if (!CreateProcessW(shell, command, NULL, NULL, TRUE, 0, NULL, NULL, &startup, &process)) return 1;
  /*
   * Stay until the app has stopped, then pass on its result. If we left early, the
   * window would no longer belong to a running program.
   */
  WaitForSingleObject(process.hProcess, INFINITE);
  DWORD code = 1;
  GetExitCodeProcess(process.hProcess, &code);
  return (int)code;
}
