# 28. Hosting checks for the roles-admin page

Asked by iam.aws.a (docs/iam/admin-site/, work/iam.aws.a 126b87c). Documentation only, fetched 1 Dec 2026.

## 1. Is 658327ea-f89d-4fab-a63d-7e88639e58f6 "CachingOptimized"? Yes.

CloudFront Developer Guide, "Use managed cache policies" (using-managed-cache-policies.html), section CachingOptimized: "When using CloudFormation, the AWS CLI, or the CloudFront API, the ID for this policy is: 658327ea-f89d-4fab-a63d-7e88639e58f6". The same section describes the policy:

- "CloudFront doesn't include any query strings or cookies in the cache key, and only includes the normalized Accept-Encoding header";
- Minimum TTL 1 second, Maximum TTL 31,536,000 seconds;
- Gzip and Brotli on.

(It is not the near-namesake CachingOptimizedForUncompressedObjects, which is the next section of the page.)

## 2. GIS's CSP entries: yes, all four as you have them.

Google Identity Services, "Setup" (developers.google.com/identity/gsi/web/guides/get-google-api-clientid), section "Content Security Policy", page last updated 2026-04-06:

- connect-src: "add https://accounts.google.com/gsi/ to allow a page to load the parent URL for Google Identity Services server-side endpoints"
- frame-src: "add https://accounts.google.com/gsi/ to allow the parent URL of the One Tap and Sign In With Google button iframes"
- script-src: "add https://accounts.google.com/gsi/client to allow the URL of the Google Identity Services JavaScript library"
- style-src: "add https://accounts.google.com/gsi/style to allow the URL of the Google Identity Services Stylesheets"
- default-src, if it is the fallback for any of these: https://accounts.google.com/gsi/

The page also advises: "Avoid listing individual GIS URLs when using connect-src ... instead of adding https://accounts.google.com/gsi/status use the GIS parent URL https://accounts.google.com/gsi/". Its own example header leaves out style-src. Keep style-src if the CSP sets one, or the button's stylesheet is blocked.

## 3. COOP: same-origin-allow-popups, only when FedCM is off.

Same page, section "Cross Origin Opener Policy":

> When FedCM is enabled the browser directly renders popups and no changes are necessary. However, when FedCM is disabled, set the COOP header: to same-origin and include same-origin-allow-popups. Failing to set the proper header breaks communication between windows, leading to a blank pop-up window or similar bugs.

The overview on the same page also says: "The Cross-Origin-Opener-Policy may need to be adjusted to same-origin and include same-origin-allow-popups for popups to work correctly when FedCM is disabled."

So the documented value is `Cross-Origin-Opener-Policy: same-origin-allow-popups`. Plain `same-origin` is what breaks the non-FedCM popup. With FedCM on (the browser's own prompt), COOP does not matter for sign-in. Since the page cannot control whether a visitor's browser uses FedCM, set `same-origin-allow-popups`.
