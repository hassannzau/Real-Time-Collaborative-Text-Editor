# Real-Time Collaborative Text Editor (university project)

## Stack
- backend/: Java 21, Spring Boot 3, Maven, Spring WebSocket (STOMP), Spring Data JPA, Flyway, MySQL 8
  - Base package: `com.collab.editor`
- frontend/: React + TypeScript (Vite), CodeMirror 6, @stomp/stompjs
- docker-compose.yml runs MySQL for development (not set up yet)
- For now, local development uses the local MariaDB 10.11: database `real_time_collaborative`
  (tests: `real_time_collaborative_test`), user from DB_USERNAME/DB_PASSWORD (defaults in application.properties).
  Flyway owns the schema; Hibernate `ddl-auto` stays `none`.

## Rules
- The CRDT is my own RGA implementation. Never use Yjs, Automerge or any CRDT/OT library.
- CRDT code is pure: no Spring, no network, no database. Java in backend/src/main/java/com/collab/editor/crdt, TypeScript in frontend/src/crdt.
- Character ID = (counter, siteId), Lamport clock, compare counter then siteId.
- Deletes leave tombstones. Applying an op twice must change nothing.
- Shared test vectors live in test-vectors/*.json and must pass in BOTH languages.
- Every feature comes with tests. Run tests before saying a step is done.
- Keep explanations simple; I must be able to explain all code to my teacher.

## Commands
- Backend tests: cd backend && ./mvnw test
- Frontend tests: cd frontend && npm test
- Database: docker compose up -d
