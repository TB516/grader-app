import type { AssignmentName } from '../../shared/assignments';
import type { Check } from '../grading/check';
import { httpApi1 } from './http-api-1';
import { httpApi2 } from './http-api-2';
import { simpleHttp } from './simple-http';
import { simpleModels } from './simple-models';
import { streamingMedia } from './streaming-media';

export const checksByAssignment: Record<AssignmentName, Check[]> = {
  'Simple HTTP': simpleHttp,
  'Streaming Media': streamingMedia,
  'HTTP API I': httpApi1,
  'HTTP API II': httpApi2,
  'Simple Models': simpleModels
};
