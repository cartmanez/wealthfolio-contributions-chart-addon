# WealthFolio Contributions Chart Addon

A [WealthFolio](https://wealthfolio.app/) addon for viewing contributions over time.

## Features

- View net contributions by month or year, with an optional cumulative trend line
- Optional account value and account-level breakdown overlays
- Account and account-group filters
- Preset and custom date ranges
- Filters and date selections are remembered

## Installation

Build `contributions-chart-addon.zip`, then install it from the addon area in WealthFolio. Open **Contributions** in the sidebar.

## Development

```bash
npm install
npm run build
```

The bundle is written to `dist/addon.js`.

To create the installable package:

```bash
pnpm package
```

Or, with Docker:

```bash
./build.sh
```

## Permissions

The addon reads activities, accounts, portfolio valuations, and the base-currency setting. It does not modify account data.

## License

[MIT](LICENSE)
