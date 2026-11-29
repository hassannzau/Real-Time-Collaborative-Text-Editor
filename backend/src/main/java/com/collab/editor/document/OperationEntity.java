package com.collab.editor.document;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;
import java.time.Instant;

/**
 * One row of the {@code operations} table: the op number {@code seq} of a document, stored as
 * JSON (the same JSON the clients send, see OpJson).
 */
@Entity
@Table(name = "operations")
@IdClass(OperationId.class)
public class OperationEntity {

    @Id
    @Column(name = "document_id", length = 36)
    private String documentId;

    @Id
    private long seq;

    @Column(name = "op_json", nullable = false)
    private String opJson;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    protected OperationEntity() {} // for JPA

    public OperationEntity(String documentId, long seq, String opJson) {
        this.documentId = documentId;
        this.seq = seq;
        this.opJson = opJson;
        this.createdAt = Instant.now();
    }

    public String getDocumentId() {
        return documentId;
    }

    public long getSeq() {
        return seq;
    }

    public String getOpJson() {
        return opJson;
    }
}
