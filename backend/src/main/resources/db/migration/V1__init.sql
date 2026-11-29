-- One row per shared document.
CREATE TABLE documents (
    id         CHAR(36)     NOT NULL,          -- UUID as text
    title      VARCHAR(255) NOT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id)
);

-- The operation log: every CRDT op of a document, numbered by seq (1, 2, 3, ...).
-- Replaying all ops of a document in seq order rebuilds its text.
CREATE TABLE operations (
    document_id CHAR(36)     NOT NULL,
    seq         BIGINT       NOT NULL,
    op_json     JSON         NOT NULL,
    created_at  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (document_id, seq),
    CONSTRAINT fk_operations_document FOREIGN KEY (document_id) REFERENCES documents (id)
);
