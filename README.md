# Karmesh AutoTube

Responsive YouTube creator dashboard frontend.

## GitHub Pages setup
1. Create a public repository named `karmesh-autotube`.
2. Upload `index.html`, `style.css`, `script.js`, and `README.md` to the repository root.
3. Go to Settings → Pages.
4. Choose Deploy from a branch, branch `main`, folder `/(root)`, then Save.
5. Open the published website.

## Important
This repository contains the dashboard frontend only. GitHub Pages cannot run Node.js or securely store OAuth secrets. Real Google sign-in and YouTube uploads require a separately deployed HTTPS backend. Do not put a Google Client Secret, refresh token, or private key in these files or in a public repository. The Connect and Upload controls will work only after the backend is deployed and configured.
