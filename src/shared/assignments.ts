/** Assignment names in display order. The main process implements checks for each one. */
export const assignmentNames = [
  'Simple HTTP',
  'Streaming Media',
  'HTTP API I',
  'HTTP API II',
  'Simple Models'
] as const;

export type AssignmentName = (typeof assignmentNames)[number];
