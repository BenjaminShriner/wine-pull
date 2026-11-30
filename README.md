# Joseph Decuis Wine Pull

Tablet app for pulling, returning and looking up wines. Every change updates the
"Current Inventory" column of the restaurant's Google Sheet, through the sheet's own
Google Apps Script web app.

This repository holds only the app screen. It contains no wine list, no tablet key and
no sheet address: those are entered on the tablet, and the inventory stays in the
private Google Sheet. Without the tablet key the script answers nothing.

## Using it

1. Open the setup link from the setup guide on the tablet in Chrome. It fills in the
   sheet's address.
2. Install it (Chrome menu, Install app or Add to home screen). It then opens full
   screen, with its own icon, even with no Wi-Fi.
3. Set a manager PIN, type the tablet key, tap Connect.

## Files

- `index.html`, `app.css`, `app.js`: the app
- `sw.js`, `manifest.webmanifest`, `icons/`: install and offline support
- `fonts/`: Merriweather (SIL Open Font Licence), a stand-in for the restaurant's FF Tisa

## google-script/Index.html

The same screen packed into one file, served by the Google Apps Script itself (its web
app link opens this version). Kept here so the script editor can load it.
