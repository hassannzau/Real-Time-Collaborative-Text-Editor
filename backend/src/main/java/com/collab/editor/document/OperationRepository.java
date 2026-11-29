package com.collab.editor.document;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

/** Spring Data builds the queries from the method names. */
public interface OperationRepository extends JpaRepository<OperationEntity, OperationId> {

    /** The whole op log of a document, oldest first. Used to rebuild its Replica. */
    List<OperationEntity> findByDocumentIdOrderBySeqAsc(String documentId);

    /** The ops a client missed: everything after {@code seq}, oldest first. */
    List<OperationEntity> findByDocumentIdAndSeqGreaterThanOrderBySeqAsc(String documentId, long seq);
}
