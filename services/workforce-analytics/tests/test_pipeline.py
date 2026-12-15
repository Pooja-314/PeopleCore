from app.pipeline import RawKnowledgeRecord, run_knowledge_pipeline


def test_pipeline_ingestion_deduplication_and_empty_handling():
    records = [
        RawKnowledgeRecord(
            tenantId="ACME",
            sourceRef="policy://remote-work",
            title="Remote Work Policy",
            content="Employees may work remotely up to 3 days per week. Core collaboration hours are 10:00 to 15:00 local time. Home office stipends are reimbursed quarterly.",
            allowedRoles=["EMPLOYEE", "ADMIN"],
        ),
        # Exact duplicate should be skipped
        RawKnowledgeRecord(
            tenantId="ACME",
            sourceRef="policy://remote-work",
            title="Remote Work Policy",
            content="Employees may work remotely up to 3 days per week. Core collaboration hours are 10:00 to 15:00 local time. Home office stipends are reimbursed quarterly.",
            allowedRoles=["EMPLOYEE", "ADMIN"],
        ),
        # Empty / too short should be skipped cleanly
        RawKnowledgeRecord(
            tenantId="ACME",
            sourceRef="policy://empty",
            title="Empty Doc",
            content="   ",
            allowedRoles=["EMPLOYEE"],
        ),
    ]

    result = run_knowledge_pipeline(records)
    assert result.processedDocuments == 1
    assert result.skippedDuplicates == 1
    assert result.skippedEmpty == 1
    assert result.totalChunks >= 1
    assert len(result.chunks[0].embedding) == 64
    assert len(result.errors) == 0
