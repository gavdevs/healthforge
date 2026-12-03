# Share body-weight units on Light Phone and web

## Why

The Light Phone hard-codes kilograms, and the web weigh-in can reinterpret a draft when the display preference changes. Both clients should use the existing server preference without altering measurements.

## What Changes

- Offer Imperial and Metric on the phone's Body screen and web Progress. Retain the last confirmed preference on the phone offline.
- Use the selected units for weight entry and readouts. Keep the unit of an in-progress draft fixed until submission or cancellation.
- Leave food grams, water/energy overrides, workout entry, storage, API and MCP contracts unchanged.

## Capabilities

### Modified Capabilities

- `weight-trend`: shared unit selection, weigh-in validation, history, trend, and weekly rate readouts.

## Impact

Light Phone Body and Plan; web Progress, Check-in and nutrition plan weight readouts; client tests and emulator evidence. No server migration.
