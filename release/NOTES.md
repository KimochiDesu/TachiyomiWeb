## Host it on Windows with one setup file

- **TachiyomiWeb Server for Windows**: download the setup file, run it, and your PC hosts Tachiyomi Web. No Docker, no terminal and no administrator rights: Node.js and Java come with it, and it installs just for you.
- **A manager app** (TachiyomiWeb Server in the Start menu) makes your admin account and picks the port on first start, then starts and stops the server, shows whether it runs and how many extensions are installed, and lists the addresses to open on your phone, tablet or other PCs on the same Wi-Fi, with copy and open buttons.
- **Accounts** in the manager: add people, set a new password, make or remove admins, remove accounts.
- **Runs in the background**: closing the window keeps the server going in the tray, it can start with Windows, and it can keep the PC awake while serving. A log view shows what the server says.
- **Allow through firewall** adds the Windows Firewall rule other devices need, asking for administrator permission only for that.
- **Your data stays put**: accounts, libraries, extensions and nightly backups live in `%LOCALAPPDATA%\TachiyomiWeb Server\data`. Installing a new version keeps them, and so does uninstalling, unless you choose to delete them.

## Desktop app

- **The Windows desktop app is rebuilt** as a small native program: the same window onto your server, with the server's address asked on first start, full screen with F11, Ctrl+Shift+S to change the server, and a page with **Try again** when the server can't be reached. It keeps the server address the earlier version used.

## Downloads

- **TachiyomiWeb-Server-Setup-v1.4.0.exe**: installs and runs the server on a Windows 10 or 11 PC.
- **TachiyomiWeb-Desktop-Windows-v1.4.0.zip**: the desktop app for Windows 10 and 11. Unzip it anywhere and run TachiyomiWeb.exe.
- **TachiyomiWeb-v1.4.0.apk**: the Android app (Android 8 or newer).
- **TachiyomiWeb-Server-v1.4.0.zip**: the server for Docker or your own setup; see the README inside.
- **SHA256SUMS.txt**: checksums.
