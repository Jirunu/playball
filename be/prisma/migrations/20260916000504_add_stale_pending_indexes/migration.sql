-- CreateIndex
CREATE INDEX "betting_events_metadataHash_idx" ON "betting_events"("metadataHash");

-- CreateIndex
CREATE INDEX "pending_event_metadata_createdAt_idx" ON "pending_event_metadata"("createdAt");
