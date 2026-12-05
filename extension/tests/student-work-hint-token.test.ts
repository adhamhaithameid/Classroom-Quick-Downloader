import { describe, expect, it } from 'vitest';
import { resolveStudentWorkUserHint } from '../src/student_work/hint-token';

// Bead ug4l: the bare ?u= query key is the Classroom authuser convention
// (resolver.ts reads it as authuser; background-auth-utils pins it). Reading
// the SAME key as a student hint armed strict-hint resolution on account
// URLs — the marker scan could then lock onto a literal "4" near another
// student's Drive URL. The student hint lives in ?userId= or the SPA hash
// (#u=...), never in the query u key.
describe('resolveStudentWorkUserHint', () => {
  it('ignores the query u key — it is the authuser slot, not a hint', () => {
    expect(
      resolveStudentWorkUserHint(
        'https://classroom.google.com/c/C/a/A/submissions/by-status/and-sort-name/all/all?u=4',
      ),
    ).toBeNull();
  });

  it('still reads userId from the query', () => {
    expect(
      resolveStudentWorkUserHint(
        'https://classroom.google.com/g/tg/course/work/submission?userId=123456',
      ),
    ).toBe('123456');
  });

  it('still reads u and userId from the hash fragment', () => {
    expect(
      resolveStudentWorkUserHint(
        'https://classroom.google.com/g/tg/course/work/submission#u=USER_42',
      ),
    ).toBe('USER_42');
    expect(
      resolveStudentWorkUserHint(
        'https://classroom.google.com/g/tg/course/work/submission#userId=123456',
      ),
    ).toBe('123456');
  });
});
