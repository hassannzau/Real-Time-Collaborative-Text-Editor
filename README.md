# Real-Time Collaborative Text Editor

A Google-Docs-style text editor where several people edit the same document at the same time.
Every keystroke is sent to the other users within 50 ms, and all editors always end up with
**exactly the same text**, even when people type at the same position at the same moment, lose
their connection, or the server restarts.

The synchronisation is done with my own implementation of a **CRDT** (Conflict-free Replicated Data
Type), the **RGA** (Replicated Growable Array) algorithm, written twice: in Java for the server and
in TypeScript for the browser. No CRDT/OT library is used.


## Features
- Create a document with one click; the page URL is the share link (with a copy button).
- Live collaborative editing in a CodeMirror 6 editor.
- Concurrent edits never conflict: everyone converges to the same text, and words typed at the same
  spot are never mixed letter by letter.
- Status badge: *connected* / *Reconnecting…*.
- Works through connection drops: unsent edits are kept in an outbox and resent after reconnecting.
- Documents are stored in the database as an operation log and survive server restarts.
- Undo (Ctrl+Z) only undoes your own edits, never other people's.

## Architecture
 ````
 Browser (React + CodeMirror)                         Server (Spring Boot)                 Database
┌──────────────────────────────┐                    ┌──────────────────────────────┐     ┌──────────────┐
│ CodeMirror editor            │                    │ SyncController (STOMP)       │     │ documents    │
│   ▲ remote changes  │ typing │                    │ DocumentController (REST)    │     │ operations   │
│   │                 ▼        │   STOMP over       │            │                 │     │  (op log:    │
│ Editor adapter               │   WebSocket /ws    │ SyncService                  │────▶│  seq + JSON) │
│   │                 │        │ ─────────────────▶ │  - one Replica per open doc  │     └──────────────┘
│ Replica (TS CRDT)   │        │   ops in batches   │  - skips duplicates          │
│                     ▼        │                    │  - gives each op a seq,      │
│ SyncClient + Outbox          │ ◀───────────────── │    saves it, broadcasts it   │
│                              │   {seq, op} to all │ Replica (Java CRDT)          │
└──────────────────────────────┘                    └──────────────────────────────┘
`````
**The CRDT (RGA).** The text is a linked list of characters. Every character has a unique id
`(counter, siteId)`: `counter` comes from a Lamport clock, `siteId` identifies the browser tab.
There are only two operations:

- `insert(id, afterId, ch)`: "put `ch` right after the character `afterId`".
- `delete(targetId)`: the character becomes a *tombstone* (hidden, but kept in the list).

When several characters are inserted after the same character, they are ordered by id, biggest
first (compare `counter`, then `siteId`). Every replica compares ids the same way, so every replica
builds the same list, whatever order the ops arrive in. Applying an op twice changes nothing,
and an op that arrives before the character it refers to waits in a *pending buffer*.
See the long comment on `integrateInsert` in
[`Replica.java`](backend/src/main/java/com/collab/editor/crdt/Replica.java).

**How an edit travels.**

1. You type. CodeMirror reports the change; the *editor adapter* turns it into `localInsert` /
   `localDelete` calls on the browser's replica, which return ops.
2. The *SyncClient* puts the ops in the *outbox* and sends them every 50 ms to `/app/doc/{id}/ops`.
3. The server's `SyncService` applies each op to its own replica (skipping duplicates), gives it the
   next sequence number `seq`, saves it in the `operations` table and broadcasts `{seq, op}` on
   `/topic/doc/{id}`.
4. Other browsers apply the op to their replica, which reports the visible change
   ("insert 'x' at index 4"); the adapter shows it in CodeMirror without moving their cursor and
   without sending it back. Your own op coming back is the *acknowledgement*: it leaves the outbox.

**Joining / reconnecting.** A page loads the document with `GET /api/documents/{id}` (text, CRDT
state and the last `seq`), subscribes, then sends a *join* with its last `seq`; the server sends back
only the ops it missed. After a reconnect, everything still in the outbox is sent again (the server
ignores ops it already has).

**API.**

| What | Where |
|------|-------|
| Create a document | `POST /api/documents` → `{"id": "..."}` |
| Load a document | `GET /api/documents/{id}` → `{id, title, text, state, lastSeq}` |
| Health check | `GET /api/health` → `{"status": "ok"}` |
| WebSocket (STOMP) | `/ws` |
| Send ops | `/app/doc/{id}/ops` with `{"ops": [...]}` |
| Join | `/app/doc/{id}/join` with `{"lastSeq": n}` → reply on `/user/queue/doc` |
| New ops (everyone) | `/topic/doc/{id}` → `{"seq": n, "op": {...}}` |

Op JSON (identical in Java and TypeScript):

```json
{"type":"insert","id":{"counter":2,"siteId":"A"},"afterId":{"counter":1,"siteId":"A"},"ch":"b"}
{"type":"delete","targetId":{"counter":2,"siteId":"A"}}
```

### Project layout
````
Real-Time-Collaborative-Text-Editor
├── backend/                         Java 21, Spring Boot 3, Maven
│   └── src/main/java/com/collab/editor/
│       ├── crdt/                    the RGA CRDT (pure Java: no Spring, no network, no database)
│       ├── document/                JPA entities + repositories (documents, operations)
│       ├── sync/                    SyncService: in-memory replicas, op log, broadcasting
│       └── web/                     REST + STOMP controllers, WebSocket config
│   └── src/main/resources/
│       ├── application.properties
│       └── db/migration/V1__init.sql   (Flyway creates the tables)
├── frontend/                        React + TypeScript (Vite)
│   ├── src/crdt/                    the same CRDT in TypeScript
│   ├── src/editor/                  adapter between CodeMirror and the CRDT
│   ├── src/sync/                    SyncClient, Outbox, STOMP transport, REST calls
│   ├── src/pages/, src/components/  the UI
│   └── e2e/                         Playwright end-to-end tests
└── test-vectors/                    shared JSON test cases, run by BOTH Java and TypeScript tests
``````
## Prerequisites

| Tool | Version | Used for |
|------|---------|----------|
| Java (JDK) | 21 | backend (Maven itself comes with the project: `./mvnw`) |
| Node.js + npm | 20 or newer (developed with 22) | frontend |
| MariaDB or MySQL | MariaDB 10.11 / MySQL 8 | database (developed with a local MariaDB 10.11) |
| Google Chrome | any recent | end-to-end tests only (or Playwright's own Chromium, see below) |

## Setup

**1. Database.** Create the two databases (one for running the app, one for the tests) and a user
that can use them. For example, as an admin user in MariaDB/MySQL:

```sql
CREATE DATABASE real_time_collaborative;
CREATE DATABASE real_time_collaborative_test;
CREATE USER 'editor'@'localhost' IDENTIFIED BY 'choose-a-password';
GRANT ALL PRIVILEGES ON real_time_collaborative.*      TO 'editor'@'localhost';
GRANT ALL PRIVILEGES ON real_time_collaborative_test.* TO 'editor'@'localhost';
```

You don't create any tables: Flyway creates them on the first start (`V1__init.sql`).

**2. Database login.** The backend reads the login from environment variables:

```bash
export DB_USERNAME=editor
export DB_PASSWORD=choose-a-password
```

(If they are not set, the defaults written in `application.properties` are used. Those are meant
for the author's machine only.)

**3. Frontend dependencies.**

```bash
cd frontend
npm install
```

## Run

In two terminals:

```bash
# terminal 1: backend on http://localhost:8080
cd backend
./mvnw spring-boot:run
```

```bash
# terminal 2: frontend on http://localhost:5173
cd frontend
npm run dev
```

Open **http://localhost:5173**. The Vite dev server forwards `/api` and `/ws` to the backend, so the
browser only ever talks to port 5173.

## Run demo (reproduce it by hand)

1. Start the backend and the frontend (see *Run*).
2. Open http://localhost:5173 and click **New document**.
3. Click **Copy** next to the share link and open the link in a **second window** (better: a
   private/incognito window, or another browser, so it is really a second user). Put the two windows
   side by side. Both badges should say **Connected**.
4. **Live typing:** type in window 1. The text appears in window 2 as you type, and the other way
   round.
5. **Same position, same time:** type `Hello world` in one window. In both windows, click right
   after `Hello`. Now type `AAAA` in one window and `BBBB` in the other at the same time (or
   quickly one after the other, before the first one shows up). Both windows end with the same
   text, either `HelloAAAABBBB world` or `HelloBBBBAAAA world`, never a mix like `HelloABABABAB`.
6. **Cursor stays put:** put the cursor in the middle of a word in window 2, then type at the
   start of the document in window 1. The cursor in window 2 stays next to the same letter.
7. **Offline edits:** stop the backend (Ctrl+C in terminal 1). The badges change to
   **Reconnecting…**. Keep typing in window 1. Start the backend again (`./mvnw spring-boot:run`):
   the badges go back to **Connected** and window 2 receives what was typed while the server was
   down.
8. **Saved:** reload either window, or open the link in a third one: the same text is there.

## Tests

| Command | What it tests | Needs |
|---------|---------------|-------|
| `cd backend && ./mvnw test` | Java CRDT (unit tests, jqwik property tests, shared test vectors), JSON format, REST + STOMP integration test (two STOMP clients, duplicates, join, restart) | database `real_time_collaborative_test` |
| `cd frontend && npm test` | TypeScript CRDT (unit tests, fast-check property tests, shared test vectors), editor adapter, outbox, sync client (with a fake network), UI components | nothing |
| `cd frontend && npm run test:e2e` | Playwright, real browsers: two users typing, two users typing at the **same position at the same time**, a stress test with simultaneous typing/deleting/new lines; checks both editors (and a fresh page load) show identical text | database `real_time_collaborative_test`, Google Chrome |

About the tests:

- **Property tests** (jqwik in Java, fast-check in TypeScript) generate hundreds of random
  scenarios: 3 replicas edit at random, ops are delivered in random order with duplicates, and all
  replicas must end with the same text. They also check that every local edit lands exactly where
  the user typed it.
- **Shared test vectors** (`test-vectors/*.json`): ops + the expected text, e.g. two concurrent
  inserts at the same position. The same files are run by the Java and the TypeScript tests, which
  proves both implementations behave the same.
- **End-to-end tests** start their own backend (port 8081, test database) and frontend (port 5174),
  so they don't touch your data and can run while the app is running. They use your installed
  Google Chrome. Without Chrome, run `npx playwright install chromium` once and run the tests with
  `CI=1 npm run test:e2e` (which uses Playwright's Chromium). To use another test database, set
  `E2E_DATASOURCE_URL`. After a failure, `npx playwright show-report` shows what happened.

## Configuration

| Setting | Default | Meaning |
|---------|---------|---------|
| `DB_USERNAME` / `DB_PASSWORD` | see `application.properties` | database login |
| `SPRING_DATASOURCE_URL` | `jdbc:mariadb://localhost:3306/real_time_collaborative` | database (a `jdbc:mysql://` URL works too: both drivers are included) |
| `SERVER_PORT` | `8080` | backend port |
| `APP_ALLOWED_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | web pages allowed to open the WebSocket |
| `BACKEND_URL` (frontend) | `http://localhost:8080` | where the Vite dev server forwards `/api` and `/ws` |

## Limitations and next steps

**Limitations**

- **Speed on big documents.** Finding a position walks the linked list from the start, so each edit
  costs time proportional to the document length, and tombstones are never removed. Fine for
  normal documents, slow for very large ones.
- **One server.** Open documents live in the memory of one server process, and messages go through
  Spring's in-memory broker. Several servers behind a load balancer would not see each other's
  users.
- **One row per character.** Every typed character is one row in the `operations` table, so the
  log grows quickly and loading a document replays the whole log.
- **Emoji and other characters outside the basic range** are stored as two UTF-16 halves. A
  concurrent edit could in theory land between the two halves of one emoji.
- **No users or permissions.** Anyone with the link can read and edit; there is no login.
- **No presence.** You don't see where the other users' cursors are or who is online.
- **Undo** only undoes your own edits, which is intended, but it is CodeMirror's local undo and not
  aware of the CRDT.
- **Offline edits are kept only while the page is open.** If you close the tab while disconnected,
  edits still in the outbox are lost.
- **Development setup only.** No production build/deployment, no HTTPS configuration.
- Integration and end-to-end tests currently use a local MariaDB; Docker (`docker-compose.yml`)
  and Testcontainers with MySQL 8 are planned but not set up yet.

**Next steps**

- `docker-compose.yml` with MySQL 8, and switch the integration test to Testcontainers.
- CI (GitHub Actions) running the backend, frontend and end-to-end tests on every push.
- Snapshots: periodically store `Replica.snapshot()` and only replay ops after it; remove
  tombstones that every user has seen.
- A faster structure for the text (e.g. a balanced tree with character counts) so finding an index
  is O(log n).
- Treat a whole emoji (a "grapheme") as one character.
- Show other users' cursors and names (presence).
- Login and per-document permissions.
- Store the outbox in the browser (IndexedDB) so offline edits survive closing the tab.
- An external message broker (e.g. RabbitMQ with STOMP) so the backend can run on several servers.
