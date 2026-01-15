# Privy Configuration for ChatGPT Widget

## Frame Ancestor Error Fix

If you see the error: **"Frame ancestor is not allowed"** or **"Privy iframe failed to load"**, you need to configure Privy to allow embedding from ChatGPT's domain.

### Steps to Fix:

1. **Go to Privy Dashboard**
   - Visit: https://dashboard.privy.io
   - Login to your Privy account

2. **Select Your App**
   - Find your app (the one using `PRIVY_APP_ID`)

3. **Navigate to Security Settings**
   - Go to **Settings** → **Security** (or **App Settings** → **Security**)
   - Look for **"Allowed Origins"** or **"Frame Ancestors"** or **"Embedded Origins"**

4. **Add ChatGPT Domains**
   - Add: `https://chatgpt.com`
   - Add: `https://*.chatgpt.com` (if wildcard is supported)
   - **IMPORTANT:** Add: `https://chatgpt-com.web-sandbox.oaiusercontent.com`
   - **IMPORTANT:** Add: `https://*.oaiusercontent.com` (ChatGPT's sandbox domain pattern)
   - Save the changes

5. **Wait for Propagation**
   - Changes may take a few minutes to propagate
   - Try refreshing the widget after 2-3 minutes

### Alternative: Check Privy Documentation

If you can't find these settings, check Privy's documentation:
- https://docs.privy.io/guide/react/security
- Search for "iframe" or "frame ancestors" or "embedded origins"

### Why This Happens:

Privy uses iframes for its login UI. For security, Privy blocks embedding from unknown domains. Since ChatGPT (`chatgpt.com`) is not a default allowed domain, you must explicitly add it.

### Testing:

After adding the domain:
1. Rebuild and redeploy your widget
2. Try connecting a wallet in ChatGPT
3. The Privy login modal should now load without the frame ancestor error

