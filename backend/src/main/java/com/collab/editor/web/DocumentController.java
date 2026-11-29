package com.collab.editor.web;

import com.collab.editor.crdt.Op;
import com.collab.editor.document.DocumentEntity;
import com.collab.editor.document.DocumentRepository;
import com.collab.editor.sync.DocumentNotFoundException;
import com.collab.editor.sync.SyncService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** REST API for documents. */
@RestController
@RequestMapping("/api/documents")
public class DocumentController {

    /** Body of POST /api/documents. The body (and the title) are optional. */
    public record CreateRequest(@Size(max = 255) String title) {}

    public record CreateResponse(String id) {}

    /** Everything a client needs to open a document. {@code state} is a list of ops (see Replica.snapshot). */
    public record DocumentResponse(String id, String title, String text, List<Op> state, long lastSeq) {}

    private final DocumentRepository documents;
    private final SyncService sync;

    public DocumentController(DocumentRepository documents, SyncService sync) {
        this.documents = documents;
        this.sync = sync;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public CreateResponse create(@Valid @RequestBody(required = false) CreateRequest request) {
        String title = request == null || request.title() == null || request.title().isBlank()
                ? "Untitled document"
                : request.title().strip();
        DocumentEntity doc = documents.save(new DocumentEntity(title));
        return new CreateResponse(doc.getId());
    }

    @GetMapping("/{id}")
    public DocumentResponse get(@PathVariable String id) {
        DocumentEntity doc = documents.findById(id).orElseThrow(() -> new DocumentNotFoundException(id));
        SyncService.Snapshot snap = sync.snapshot(id);
        return new DocumentResponse(doc.getId(), doc.getTitle(), snap.text(), snap.state(), snap.lastSeq());
    }

    @ExceptionHandler(DocumentNotFoundException.class)
    @ResponseStatus(HttpStatus.NOT_FOUND)
    public void notFound() {}
}
