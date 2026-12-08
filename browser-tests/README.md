# Browser tests

The existing Vite app loads the built Taquito ESM artifacts. Playwright runs the
package smoke scenarios and HTTP behavior tests in real browsers.

Install Chrome with `npx playwright install chrome` if it is not already present.
Install the other browsers and Linux libraries with:

```sh
npx playwright install --with-deps firefox webkit
```

The root `test:browser:*` scripts build the packages and check their ESM imports
before they start Playwright.

Some browsers replay a dropped connection within one native fetch call, including
POST requests. The page counts calls through a transparent wrapper around native
fetch. It does not replace responses or errors. Recovery tests keep the server
unavailable until the browser reports a failed request, so success requires a
Taquito retry. Request records separately verify the bytes sent to the server.
