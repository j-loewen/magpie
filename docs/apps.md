# Apps for Windows and Android

Two small apps show Magpie in its own window. They contain no notes and no copy of Magpie: you tell them where your server is, and they open it. Updating the server updates what you see in the apps.

You don't need them, the browser works too. What they add:

| | Browser | Windows app | Android app |
|---|---|---|---|
| Own window without an address bar | Only with HTTPS | Yes, also with plain HTTP | Yes, also with plain HTTP |
| In the share menu of other apps | Only with HTTPS, installed with Chrome or Edge | No | Yes, also with plain HTTP |

On iPhone, iPad, Mac and Linux, use the browser: see [Install as an app](user-guide.md#install-as-an-app).

## Install

Download the files from the [latest release](https://github.com/j-loewen/magpie/releases/latest), under **Assets**. In Magpie, **Settings → Apps for phone and computer → Download the apps** leads there too.

The apps need Magpie 0.6 or later on the server.

### Windows

There are two downloads with the same app:

- **Installer**, `magpie-<version>.msi`: open it and follow the steps. It installs for your Windows account only, needs no administrator rights, and adds Magpie to the Start menu and the desktop.
- **ZIP file**, `magpie-<version>-windows.zip`: to use Magpie without installing it. Extract it to a folder where it can stay, then start `Magpie.exe`.

The app isn't signed, so Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**.

Requires Windows 10 or 11 with Microsoft's WebView2 Runtime. Windows 11 includes it, and the installer adds it if it's missing. For the ZIP file on Windows 10, you may have to [install it](https://developer.microsoft.com/microsoft-edge/webview2/) yourself.

Both keep the server's address and your sign-in in your Windows user folder, not next to `Magpie.exe`.

### Android

1. Open `magpie-<version>.apk` on the phone.
2. Android asks whether your browser or file manager may install unknown apps. Allow it, go back and tap **Install**. You can turn it off again afterwards.

Requires Android 8 or later.

> [!NOTE]
> Google plans to require that developers of apps from outside the Play Store are registered with their identity, worldwide from 2027. Magpie isn't registered yet. Once the rule applies on your phone, installing may take extra steps.

### Checking the download

`SHA256SUMS` in the release lists the checksums. On Windows, compare with `Get-FileHash magpie-<version>.msi`.

## Connect to your server

On the first start the app asks for the server's address. Enter it as you would in the browser, e.g. `192.168.1.5:8085` or `magpie.example.com`. Without `http://` or `https://` in front, the app tries HTTPS first.

**On Android you can scan it instead:**

1. Open Magpie on your computer and go to **Settings → Apps for phone and computer**. It shows the address as a QR code. If you opened Magpie as `localhost`, replace that with the server's address in your network.
2. In the app, tap **Scan QR code**.

The code holds only the address, no password.

Good to know:

- If your server has a `BASE_URL` that starts with `https://`, use that address. Signing in through the plain HTTP address doesn't work then, in the apps as in the browser.
- **Self-signed certificates:** install the certificate (or your own certificate authority) on the device first. The apps never skip certificate errors.

### Sign in

Sign in with your password as usual. **Sign in with GitHub** (or your organisation's sign-in) opens your normal browser, where your accounts and passkeys are. When you are done there, the browser brings you back to the app; it may ask whether it may open Magpie. The browser itself isn't signed in to Magpie afterwards.

### Change the server

**Change server** is in the menu at your name and on the sign-in page. If the server can't be reached, the app offers it by itself. It also works another way:

- **Windows:** Ctrl+Shift+S
- **Android:** long press on the app icon

## Share to Magpie on Android

Choose **Share** in another app, then **Magpie**:

- A **web page** becomes a link note, **text** a text note. The note opens, so you can check it.
- **Pictures, PDFs and other files** become a File note each, also several at once. Text that came along goes into each note's notes.

New notes go to Home. If you aren't signed in yet or the server can't be reached, the app keeps what you shared and saves it once you are in. That goes for the last thing you shared, for up to a day.

The Windows app can't appear in the Windows share menu. To keep a file, drag it onto a new File note.

## Files on Android

**Open** shows a file in the app your phone uses for it, e.g. a PDF viewer. **Download** asks where to save it.

## Updating the apps

The apps don't update themselves, and rarely need to. Download the new version and install it over the old one; the server and your sign-in are kept. With the ZIP file, close Magpie and replace `Magpie.exe`.

The Windows installer doesn't replace a newer version with an older one. To go back, uninstall Magpie first.
