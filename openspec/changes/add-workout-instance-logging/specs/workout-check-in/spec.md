# Workout check-in delta

## Purpose

Let the owner optionally record how they feel before training and review weekly observations alongside the existing weight trend, with explicit data coverage and no readiness judgment.

## ADDED Requirements

### Requirement: Optional daily self-report

Web and LP3 SHALL offer one optional owner-entered check-in per profile and server-local date, accessible before a workout and independent of any plan or workout. The owner SHALL be able to skip it without writing or blocking training and explicitly edit or clear a recorded metric. A check-in SHALL accept only valid observed values, not predictions or inferred values.

#### Scenario: Report any subset without inventing observations

- **WHEN** the owner records sleep duration for the previous sleep period (whole minutes, 0–1440) and soreness (integer 0–4: none, mild, moderate, high, very high), but leaves energy blank
- **THEN** the named local date records those two values only and energy remains unknown
- **AND** energy when recorded uses integer 0–4 (very low, low, moderate, high, very high); neither `0` for sleep nor `0` on either scale is treated as missing

#### Scenario: Skip, clear and edit

- **WHEN** the owner dismisses an empty form, edits only energy later, or explicitly clears the last recorded metric
- **THEN** dismissal writes nothing; editing leaves unspecified metrics intact; clearing the last metric leaves no current observation for that date
- **AND** concurrent edits require a fresh revision, an identical operation retry returns the original result, and an invalid or future-dated request leaves all values unchanged

### Requirement: Weekly context shows the denominator for each metric

Authorized web, LP3 and MCP weekly review SHALL show the same observations and coverage for seven server-local calendar dates ending on the requested nonfuture review date (default today), alongside the existing weight trend and its own window and units. Each wellness metric SHALL have its own count and denominator; missing metrics SHALL stay unknown and SHALL NOT enter an aggregate. Review SHALL NOT infer values, score readiness, diagnose, or alter workouts or nutrition calculations.

#### Scenario: Uneven coverage across a local week

- **WHEN** a seven-date range crossing a daylight-saving change contains three sleep reports (including 0), two energy reports, one soreness report and two weigh-in dates
- **THEN** the response names the inclusive start, end and server time zone and reports sleep 3/7, energy 2/7, soreness 1/7 and weigh-ins 2/7, each based on distinct local dates with that observation
- **AND** it shows dated values, averages from recorded observations only when present, and the existing weight trend/rate unchanged with its own date bounds; historical or time-off dates within the requested week are not silently removed from these denominators

#### Scenario: Empty or current-day-only context

- **WHEN** the review week contains no observations, or only a recorded zero on the current local date
- **THEN** empty metrics show 0/7 and unavailable averages, and the metric with a recorded zero shows 1/7 and a numeric zero average
- **AND** existing diary/adherence coverage remains separately labeled with its own eligibility rules, rather than being repurposed as a check-in denominator

### Requirement: Check-in access is explicitly scoped

Check-in writes SHALL be owner-only from web or LP3. The owner SHALL be able to read their own records; explicitly authorized Coach access SHALL be read-only and limited to the requested weekly context for that profile. Access SHALL be enforced at the server boundary; deployments without verified identity and permission SHALL NOT expose the new data. These reads SHALL NOT use shared caches or expose observations in unrelated tools, unprotected exports or telemetry.

#### Scenario: Possessing an endpoint URL is not permission

- **WHEN** an unauthenticated caller, unauthorized MCP principal, or another profile requests the daily check-in or weekly context directly, or an unauthenticated caller requests a generic data export
- **THEN** new data is not disclosed, even when using the existing summary path, and a rejected write creates no record
- **AND** the authorized Coach can read weekly context but cannot create, edit or clear observations; the pre-existing summary fields continue to follow their existing contract
