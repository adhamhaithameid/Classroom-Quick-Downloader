// filepath: extension/tests/student-work-any-language.test.ts
/**
 * Student-work pages must not depend on English labels or on Google's class
 * names (bead 4974). The markup is the known student-work card with new class
 * names, in several page languages.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as byStatus from '../entrypoints/student_work_by_status.content';
import * as sidecar from '../entrypoints/student_work_sidecar.content';

const BY_STATUS = 'https://classroom.google.com/c/C/a/A/submissions/by-status/and-sort-name/all/all';
const BY_STUDENT = 'https://classroom.google.com/c/C/a/A/submissions/by-student/S';

const card = (label: string, title: string, n: number) => `
  <div class="new1"><a class="new2" aria-label="${label}" href="https://classroom.google.com/g/tg/C/A/view${n}">
    <div>${title}</div><div>PDF</div></a></div>`;
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('.cqd-download-btn')];
const names = () => buttons().map((btn) => btn.getAttribute('aria-label') ?? '');

function open(url: string, html: string): void {
  vi.stubGlobal('location', new URL(url));
  document.body.innerHTML = html;
  byStatus.setStudentWorkByStatusRunningForTest(true);
  sidecar.setStudentWorkSidecarRunningForTest(true);
  byStatus.scanStudentWorkByStatus(document);
  sidecar.scanStudentWorkLinks(document);
}

describe('student work in any language, with any class names', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });
  afterEach(() => {
    byStatus.resetStudentWorkByStatusForTest();
    sidecar.resetStudentWorkSidecarForTest();
    vi.unstubAllGlobals();
  });

  it.each([
    ['English', 'Attachment: PDF: essay.pdf', 'essay.pdf'],
    ['Arabic', 'مرفق: PDF: مقال.pdf', 'مقال.pdf'],
    ['Spanish', 'Archivo adjunto: PDF: ensayo.pdf', 'ensayo.pdf'],
    ['Japanese', '添付ファイル：PDF：作文.pdf', '作文.pdf'],
  ])('%s: each file on the by-status page has one button', (_language, label, title) => {
    open(BY_STATUS, `<div id="grid">${card(label, title, 1)}${card(label, title, 2)}</div>`);

    expect(buttons()).toHaveLength(2);
    expect(names().every((name) => name.includes(title))).toBe(true);
    expect(document.querySelectorAll('[data-cqd-sw-bs-header]')).toHaveLength(1);
  });

  it('puts no button on the link that opens a student in the grading tool', () => {
    open(BY_STATUS, '<a href="https://classroom.google.com/g/tg/C/A#u=S&t=f" aria-label="Ana Ruiz"><div>Ana Ruiz</div></a>');

    expect(buttons()).toHaveLength(0);
  });

  it('finds the folder control by its link, not by the words "open folder"', () => {
    open(
      BY_STATUS,
      `<div id="pane"><div id="controls"><div class="x"><a aria-label="Abrir carpeta"
        href="https://drive.google.com/drive/folders/ABC"></a></div></div>
        <div id="grid">${card('Archivo adjunto: PDF: a.pdf', 'a.pdf', 1)}${card('Archivo adjunto: PDF: b.pdf', 'b.pdf', 2)}</div></div>`,
    );

    expect(document.querySelector('#controls [data-cqd-sw-bs-header]')).not.toBeNull();
  });

  it.each([['by-status', BY_STATUS], ['by-student', BY_STUDENT]])(
    'keeps a colon in the file name on the %s page',
    (_page, url) => {
      open(url, card('Attachment: PDF: Unit 3: notes.pdf', 'Unit 3: notes.pdf', 1));

      expect(names()).toHaveLength(1);
      expect(names()[0]).toContain('Unit 3: notes.pdf');
    },
  );

  it('puts a button on every student file at the new address of the viewer', () => {
    const base = 'https://classroom.google.com/u/1/c/C/a/A/submissions/by-status/and-sort-name';
    const work = (student: string, label: string, title: string) => `
      <div class="WkZsyc" data-submission-id="${student}"><div data-submission-id="${student}">
        <a class="JkIgWb" aria-label="${label}" href="${base}/student/${student}/tg?hl=en"><div>${title}</div></a></div></div>`;
    open(`${base}/all/all`, work('S1', 'Attachment: Image: a.png', 'a.png') + work('S2', 'Anhang: PDF: b.pdf', 'b.pdf')
      + `<a href="${base}/student/S1">Student One</a>`);
    expect(buttons()).toHaveLength(2);
    byStatus.scanStudentWorkByStatus(document);
    byStatus.scanStudentWorkByStatus(document);
    expect(buttons()).toHaveLength(2); // it added two more with every scan
    expect(buttons().every((btn) => btn.classList.contains('cqd-on-card'))).toBe(true); // else half of it is cut off
    expect(names().join()).toContain('a.png');
    expect(names().join()).toContain('b.pdf');
  });
});
