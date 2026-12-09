import { storage } from "../server/storage";
import {
  backfillLegacyRecordingMedia,
  type LegacyRecordingMediaRepository,
} from "../server/recording-media-backfill";
import {
  downloadRecordingMediaObject,
  uploadRecordingMediaObject,
} from "../server/recording-media";

const apply = process.argv.includes("--apply");
const limitArg = process.argv.find(arg => arg.startsWith("--limit="));
const maxRecordings = limitArg ? Number(limitArg.slice("--limit=".length)) : undefined;
if (maxRecordings !== undefined && (!Number.isInteger(maxRecordings) || maxRecordings < 0)) {
  console.error("--limit must be a non-negative integer");
  process.exitCode = 2;
} else {
  const repository = storage as unknown as LegacyRecordingMediaRepository;
  const result = await backfillLegacyRecordingMedia({
    repository,
    objectStore: {
      upload: uploadRecordingMediaObject,
      download: downloadRecordingMediaObject,
    },
    apply,
    maxRecordings,
  });
  console.log(JSON.stringify(result, null, 2));
  if (result.failed > 0) process.exitCode = 1;
}
