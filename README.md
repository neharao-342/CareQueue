# CareQueue

**Patient Appointment & Queue Management System**

CareQueue is a lightweight, JSON-backed appointment management application for small clinic workflows. It provides a combined registration and doctor console and a separate waiting-room display. Patients are assigned sequential appointment numbers, while the doctor controls when each patient is called and when a consultation is completed.

The application is built with Node.js, HTML, CSS and vanilla JavaScript, using KeshavSoft's reusable JSON CRUD endpoint generator for persistent storage.

Developed for the KeshavSoft Developer Hiring Assessment.

## Features

### Registration and doctor console

- Register patients using their name and 10-digit mobile number, with client- and server-side validation.
- Generate unique, sequential appointment numbers (A001, A002, etc.).
- View queue counts and filter appointments by Waiting, Called, Completed or All.
- Call a specific patient or use **Call next patient** to select the earliest waiting patient (FIFO).
- Complete the active appointment while retaining its history.
- Pause and resume consultations without interrupting patient registration.
- Synchronize queue changes across multiple doctor windows.
- Display loading feedback, connection status and meaningful error messages.

### Waiting-room display

- Show the currently called patient's name, appointment number and status.
- Show the waiting count, latest called appointment and synchronization status.
- Update automatically using WebSocket notifications and a two-second HTTP polling fallback.
- Provide independently controlled notification chimes and voice announcements, with a Test audio button.
- Support multiple display windows and full-screen mode.
- Restore the current appointment after a refresh or server restart without replaying its notification.
- Show a temporary-pause message while the doctor is on a break.

## Application Screenshots

### Registration and Doctor Interface

![Doctor dashboard](docs/doctor-dashboard.png)

### Waiting-room Display

![Waiting-room display](docs/waiting-room-display.png)

### Doctor Break Mode

![Doctor break mode](docs/break-mode.png)

## Getting Started

### Prerequisites

- Node.js 20 or newer (Node.js 22 recommended)
- npm
- A modern web browser with WebSocket and audio support for the optional features

### Installation and execution

Open a terminal in the project root (the directory containing `package.json`), then run:

```bash
npm ci
npm run generate
npm start
```

Open the following pages:

| Interface | URL |
|---|---|
| Registration and doctor console | http://localhost:3000/doctor |
| Waiting-room display | http://localhost:3000/display |

The application runs locally on `127.0.0.1`, port 3000 by default.

**Note:** `npm run generate` is a one-time setup command. It generates the CRUD handlers and initializes the live JSON file from the empty seed. The generation script refuses to overwrite an existing `output/` directory to protect stored appointment records. For subsequent sessions, run `npm start`.

## How It Works

1. Register a fictional patient using the registration form. The backend validates the input, assigns an appointment number and stores the record with status `Waiting`.
2. Open the waiting-room display in a separate browser window. Enable the chime or voice announcement through the display controls if desired.
3. Click **Call** for a specific waiting patient, or **Call next patient** to select the earliest waiting patient. The status changes to `Called`, and connected screens update automatically.
4. Click **Complete appointment** when the consultation ends. The status changes to `Completed`, and the queue becomes available for the next call.
5. When no appointment is active, click **Take a break** to pause consultations. New patients can still register, but calling is blocked until the doctor resumes.

Completing an appointment or resuming consultations never calls another patient automatically. The doctor retains control over the consultation flow.

## Technology Stack and Dependencies

| Technology / dependency | Purpose |
|---|---|
| Node.js | Backend runtime |
| HTML, CSS, vanilla JavaScript | Responsive browser interfaces |
| JSON file | Persistent appointment storage |
| `json-api-builder-create-endpoints@1.7.1` | Primary KeshavSoft development dependency; generates JSON-backed CRUD routes and handlers |
| `hono` | Runtime router compatible with the generated KeshavSoft handlers |
| `@hono/node-server` | Serves the Hono application over Node.js HTTP |
| `ws` (optional) | Server-side WebSocket transport for real-time synchronization |
| Browser APIs | Fetch, WebSocket, Web Audio, Speech Synthesis and Fullscreen |
| `node:test` | Built-in Node.js automated test runner |

The generator also installs `astring` as a transitive dependency. No frontend framework, database server or ready-made appointment management application is used.

The optional `ws` dependency supports real-time updates; the core application continues to function through HTTP polling when WebSocket is unavailable. Voice playback depends on browser and operating-system support.

## KeshavSoft Integration

The application uses KeshavSoft's `json-api-builder-create-endpoints` package for the generic storage operations rather than implementing a separate JSON CRUD engine.

- `input/api.json` defines the appointment resource, identifier, data file and CRUD endpoints.
- `scripts/generate.js` calls the package's `createEndpoints()` export with the `individual` generation style.
- The generated Hono router and handlers are stored under `output/api/v1/appointments/`.
- `src/keshavsoft-adapter.js` invokes the generated router through its `request()` method.
- The generated handlers perform the actual create, list, read and update operations on the JSON file.

The application-specific service layer implements patient validation, appointment numbering, legal status transitions, doctor availability and concurrency control. The public API does not expose the raw generated router, so requests cannot bypass these workflow rules through generic update or delete endpoints.

### Library references

- [KeshavSoft GitHub organization](https://github.com/keshavsoft)
- [KeshavSoft JSON API endpoint generator](https://github.com/keshavsoft/json-api-builder-create-endpoints)
- [KeshavSoft generator implementation](https://github.com/keshavsoft/json-api-builder-create-endpoints/tree/main/src/v9)
- [Hono router request API](https://hono.dev/docs/api/hono#request)
- [Hono Node.js server adapter](https://github.com/honojs/node-server)
- [ws WebSocket library](https://github.com/websockets/ws)

## System Architecture

```text
Registration / Doctor Console
          |
          | HTTP API requests
          v
Public API (Hono)
          |
          v
Appointment Service
  Validation, numbering, status rules,
  doctor availability, serialized operations
          |
          v
KeshavSoft CRUD Adapter
          |
          v
Generated CRUD Router and Handlers
          |
          v
JSON File (persistent appointment records)

Successful changes
          |
          v
WebSocket: queue-changed event
          |
          v
Doctor windows and waiting-room displays
          |
          +-- Fetch latest state through HTTP
          +-- Poll every 2 seconds for recovery
```

The JSON file is the source of truth for appointment records. After a successful mutation, the server broadcasts a lightweight `queue-changed` event. Clients fetch the latest state through the appropriate API endpoint instead of receiving patient records in WebSocket messages.

The waiting-room endpoint returns a limited display snapshot and does not include patient mobile numbers or the full appointment list.

## Data Model and Business Rules

Example appointment record:

```json
{
  "id": 1,
  "appointmentNumber": "A001",
  "patientName": "Demo Patient",
  "mobileNumber": "0000000001",
  "status": "Waiting",
  "createdAt": "2026-12-12T00:00:00.000Z",
  "calledAt": null,
  "completedAt": null
}
```

The server generates the internal ID, formatted appointment number, status and timestamps. Mobile numbers are stored as strings to preserve leading zeros.

```text
Waiting  --->  Called  --->  Completed
          Call         Complete
```

- Only one appointment can be in the `Called` state at a time.
- Invalid, skipped or repeated status transitions are rejected by the backend.
- FIFO calling selects the waiting record with the lowest ID.
- Completed records are retained for history and to avoid reusing appointment numbers.
- A Promise-based queue serializes operations within one Node.js process, preventing concurrent registrations or calls from violating the workflow.
- Doctor availability (`Available` or `On Break`) is independent of patient status. A break is allowed only when no appointment is active. Registration remains available during a break.
- Appointment data persists across server restarts. Doctor availability is held in server memory and resets to `Available` when the server restarts.

## API Reference

| Method | Endpoint | Description |
|---|---|---|
| GET | `/` or `/doctor` | Registration and doctor console |
| GET | `/display` | Waiting-room display |
| GET | `/api/appointments` | List all appointments |
| POST | `/api/appointments` | Register a patient |
| GET | `/api/appointments/:id` | Retrieve an appointment |
| PATCH | `/api/appointments/:id/status` | Call or complete an appointment |
| POST | `/api/appointments/call-next` | Call the earliest waiting patient |
| GET | `/api/doctor/queue` | Retrieve appointments and doctor availability |
| PATCH | `/api/doctor/status` | Pause or resume consultations |
| GET | `/api/display` | Retrieve display-safe state |
| WebSocket | `/ws` | Receive queue-change notifications |

### Example request bodies

**Register a patient — `POST /api/appointments`**

```json
{
  "patientName": "Demo Patient",
  "mobileNumber": "0000000001"
}
```

**Call an appointment — `PATCH /api/appointments/1/status`**

```json
{
  "status": "Called"
}
```

Use `"Completed"` to complete the active appointment. The path parameter is the numeric internal ID, not the formatted token.

**Pause consultations — `PATCH /api/doctor/status`**

```json
{
  "doctorStatus": "On Break"
}
```

Use `"Available"` to resume. The Call Next endpoint does not require a request body.

The API uses HTTP 201 for successful registration, 200 for successful reads and updates, 400 for invalid input, 404 for missing records, 409 for conflicting operations and 500 for unexpected server errors. Additional manual request examples are provided in `requests.http`.

## Project Structure

```text
CareQueue/
├── docs/                         Application and test screenshots
├── input/
│   ├── api.json                   CRUD resource configuration
│   └── data/appointments.json     Empty JSON seed
├── public/
│   ├── doctor.html                Registration and doctor console
│   ├── doctor.js                  Queue interactions and synchronization
│   ├── styles.css                 Doctor interface styles
│   ├── display.html               Waiting-room display
│   ├── display.js                 Live updates, audio and fullscreen
│   ├── display.css                Display styles
│   └── display-tracker.js         Announcement deduplication
├── scripts/
│   └── generate.js                KeshavSoft endpoint generation
├── src/
│   ├── server.js                  HTTP and optional WebSocket server
│   ├── app.js                     Public routes and error handling
│   ├── appointment-service.js     Appointment business logic
│   ├── keshavsoft-adapter.js       Generated CRUD integration
│   ├── display-state.js           Display data projection
│   └── realtime.js                WebSocket broadcast
├── tests/
│   ├── unit.test.js
│   ├── display.test.js
│   └── integration.test.js
├── output/                       Generated during setup; not source files
├── .gitignore
├── package.json
├── package-lock.json
├── requests.http
├── THIRD-PARTY-KESHAVSOFT-LICENSE.txt
└── README.md
```

`input/data/appointments.json` is the initial seed. The generated `output/data/appointments.json` contains live appointment records. The `output/` and `node_modules/` directories are excluded from the source distribution and can be recreated using the setup commands.

## Testing

Run the automated test suites from the project root:

```bash
npm test
npm run test:integration
```

The unit and display tests cover input validation, unique appointment numbering, concurrent requests, CRUD adapter operations, status transitions, FIFO calling, break/resume rules, display field projection and notification deduplication.

The integration tests use actual KeshavSoft-generated handlers and isolated temporary JSON stores to verify API behavior, file persistence, public assets, availability rules and WebSocket broadcasts to two connected clients. They do not modify the live patient data.

### Test Results

| Test suite | Passed | Failed |
|---|---:|---:|
| Unit and display tests | 22 | 0 |
| Integration tests | 3 | 0 |
| **Total** | **25** | **0** |

All 25 automated tests passed, with no skipped or cancelled tests. The automated tests verify backend and synchronization behavior; audible notifications and visual layout are checked separately in the browser.

![Automated test results](docs/test-results.png)

## Engineering Decisions and Debugging

| Challenge | Solution |
|---|---|
| Package availability | Version 1.9.1 was unavailable on npm. The project uses the available and tested KeshavSoft generator version 1.7.1. |
| Concurrent registrations and calls | Serialized service operations prevent duplicate appointment IDs and simultaneous active appointments within one process. |
| Doctor control over consultations | FIFO selection requires an explicit doctor action; availability is managed separately so breaks do not disrupt registration. |
| Lost WebSocket connection | Periodic HTTP polling and automatic reconnection keep the interfaces synchronized. |
| Repeated notification sounds | An announcement key combines appointment ID and calling timestamp, preventing repeated playback for the same observed call. |
| Browser audio restrictions | Chime and voice controls require user interaction; Test audio allows playback to be checked without creating an appointment. |
| Accidental data overwrites | A generation guard prevents initialization over an existing output directory. |

## Scope and Limitations

CareQueue is a local demonstration for a single doctor and a single Node.js process. It uses JSON storage without authentication, TLS, multi-process locking or guaranteed atomic file writes. It does not provide daily token resets, arbitrary record editing or deletion.

Multiple display windows and monitors on the same computer are supported; networked display devices are outside the current scope. Audio settings must be enabled again after refreshing a display, and speech availability varies by browser. Notifications reflect newly observed active calls rather than a durable event history, so a disconnected display may miss calls that finish before it reconnects.

Use fictional patient information only. The application is not intended for production medical use or exposure to an external network.

## Acknowledgements

KeshavSoft's open-source JSON API endpoint generator provides the reusable CRUD foundation for this project. The applicable upstream MIT license notice is retained in `THIRD-PARTY-KESHAVSOFT-LICENSE.txt`.
