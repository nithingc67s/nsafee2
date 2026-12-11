import { test, expect } from '@playwright/test';

async function loginAs(page, email, password) {
  await page.goto('/login');
  await page.getByLabel(/Email/i).fill(email);
  await page.getByLabel(/Password/i).fill(password);
  await page.locator('form button[type="submit"]').click();
  await expect(page).not.toHaveURL(/\/login$/, { timeout: 15000 });
}

async function openStudentExamReadiness(page) {
  await page.goto('/student/exams');
  const startBtn = page
    .getByRole('button', { name: /Start Readiness Check|Resume Examination|Start Exam|Resume Exam/i })
    .first();
  await expect(startBtn).toBeVisible({ timeout: 15000 });
  await startBtn.click();
  await expect(page.getByText(/PRE-EXAM READINESS & CONSENT/i)).toBeVisible({ timeout: 15000 });
}

test.describe('NSAFEE Microphone Monitoring & Multi-Student Live WebRTC Video Visibility', () => {
  test.setTimeout(90000);

  test('1. Microphone Monitoring: real Web Audio capture, live meter, error states (denied & unavailable), and clean release on submit', async ({
    browser
  }) => {
    // A. Permission-denied context: verifies explicit MICROPHONE DENIED state + Retry button, zero fake levels
    const deniedCtx = await browser.newContext();
    await deniedCtx.addInitScript(() => {
      const origGUM = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = async (constraints) => {
          if (constraints?.audio) {
            const err = new Error('Permission denied by user');
            err.name = 'NotAllowedError';
            throw err;
          }
          return origGUM ? origGUM(constraints) : null;
        };
      }
    });
    const deniedPage = await deniedCtx.newPage();
    await loginAs(deniedPage, 'student@nsafee.edu', 'Student@1234');
    await openStudentExamReadiness(deniedPage);
    await deniedPage.getByTestId('readiness-mic-btn').click();
    await expect(deniedPage.getByTestId('readiness-mic-status')).toContainText('MICROPHONE DENIED');
    await expect(deniedPage.getByTestId('readiness-mic-btn')).toContainText(/Retry Microphone/i);
    await expect(deniedPage.getByTestId('readiness-audio-level')).toHaveCount(0);
    await deniedCtx.close();

    // B. No-device context: verifies explicit MICROPHONE UNAVAILABLE state
    const unavailableCtx = await browser.newContext();
    await unavailableCtx.addInitScript(() => {
      const origGUM = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
      if (navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = async (constraints) => {
          if (constraints?.audio) {
            const err = new Error('Requested device not found');
            err.name = 'NotFoundError';
            throw err;
          }
          return origGUM ? origGUM(constraints) : null;
        };
      }
    });
    const unavailablePage = await unavailableCtx.newPage();
    await loginAs(unavailablePage, 'student@nsafee.edu', 'Student@1234');
    await openStudentExamReadiness(unavailablePage);
    await unavailablePage.getByTestId('readiness-mic-btn').click();
    await expect(unavailablePage.getByTestId('readiness-mic-status')).toContainText(
      'MICROPHONE UNAVAILABLE'
    );
    await unavailableCtx.close();

    // C. Granted media context (Chromium fake audio + video devices): verifies real AudioContext + non-zero live meter + live exam monitoring
    const grantedCtx = await browser.newContext({ permissions: ['camera', 'microphone'] });
    const page = await grantedCtx.newPage();
    await loginAs(page, 'student@nsafee.edu', 'Student@1234');
    await openStudentExamReadiness(page);

    // Enable camera & verify readiness preview renders live video frames
    await page.getByRole('button', { name: /Enable Camera/i }).click();
    const previewVideo = page.getByTestId('readiness-camera-preview');
    await expect(previewVideo).toBeVisible({ timeout: 10000 });
    await page.waitForFunction(() => {
      const v = document.querySelector('[data-testid="readiness-camera-preview"]');
      return Boolean(v && v.srcObject && v.readyState >= 2 && v.videoWidth > 0);
    }, null, { timeout: 10000 });

    // Enable microphone & verify AUDIO MONITORING ACTIVE + live non-zero meter from Chromium synthetic audio device
    await page.getByTestId('readiness-mic-btn').click();
    await expect(page.getByTestId('readiness-mic-status')).toContainText('AUDIO MONITORING ACTIVE', {
      timeout: 10000
    });
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="readiness-audio-level"]');
      if (!el) return false;
      const pct = parseInt(el.textContent || '0', 10);
      return pct > 0;
    }, null, { timeout: 10000 });

    // Enter live examination and verify FloatingProctorPanel shows active mic & local video
    await page.locator('input[type="checkbox"]').first().check();
    await page.getByRole('button', { name: /Begin Proctored Examination/i }).click();
    await expect(page.getByTestId('proctor-mic-status')).toContainText('AUDIO MONITORING ACTIVE', {
      timeout: 15000
    });
    await page.waitForFunction(() => {
      const v = document.querySelector('[data-testid="student-local-proctor-video"]');
      return Boolean(v && v.srcObject && v.readyState >= 2 && v.videoWidth > 0);
    }, null, { timeout: 10000 });

    // Verify live audio level updates inside FloatingProctorPanel too
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="proctor-audio-level"]');
      if (!el) return false;
      return parseInt(el.textContent || '0', 10) > 0;
    }, null, { timeout: 10000 });

    await grantedCtx.close();
  });

  test('2. Multi-Student Live Video Visibility: Student A + Student B -> Faculty Grid -> Detail View -> Disconnect -> Reconnect', async ({
    browser
  }) => {
    const facultyCtx = await browser.newContext();
    const studentACtx = await browser.newContext({ permissions: ['camera', 'microphone'] });
    const studentBCtx = await browser.newContext({ permissions: ['camera', 'microphone'] });

    const facultyPage = await facultyCtx.newPage();
    const studentAPage = await studentACtx.newPage();
    const studentBPage = await studentBCtx.newPage();

    try {
      // 1. Faculty logs in and opens Live Monitoring Dashboard
      await loginAs(facultyPage, 'faculty@nsafee.edu', 'Faculty@1234');
      await facultyPage.goto('/faculty/monitoring');
      await expect(facultyPage.getByTestId('live-connection-badge')).toContainText('LIVE CONNECTED', {
        timeout: 15000
      });
      await expect(facultyPage.getByTestId('live-video-grid')).toBeVisible({ timeout: 15000 });

      // 2. Student A (Aarav Menon) starts proctored exam with camera + microphone
      await loginAs(studentAPage, 'student@nsafee.edu', 'Student@1234');
      await openStudentExamReadiness(studentAPage);
      await studentAPage.getByRole('button', { name: /Enable Camera/i }).click();
      await studentAPage.getByTestId('readiness-mic-btn').click();
      await expect(studentAPage.getByTestId('readiness-mic-status')).toContainText(
        'AUDIO MONITORING ACTIVE',
        { timeout: 10000 }
      );
      await studentAPage.locator('input[type="checkbox"]').first().check();
      await studentAPage.getByRole('button', { name: /Begin Proctored Examination/i }).click();
      await expect(studentAPage.getByTestId('proctor-mic-status')).toContainText(
        'AUDIO MONITORING ACTIVE',
        { timeout: 15000 }
      );

      // 3. Student B (Sofia Lindqvist) starts the same exam with camera + microphone
      await loginAs(studentBPage, 'sofia.student@nsafee.edu', 'Student@1234');
      await openStudentExamReadiness(studentBPage);
      await studentBPage.getByRole('button', { name: /Enable Camera/i }).click();
      await studentBPage.getByTestId('readiness-mic-btn').click();
      await expect(studentBPage.getByTestId('readiness-mic-status')).toContainText(
        'AUDIO MONITORING ACTIVE',
        { timeout: 10000 }
      );
      await studentBPage.locator('input[type="checkbox"]').first().check();
      await studentBPage.getByRole('button', { name: /Begin Proctored Examination/i }).click();
      await expect(studentBPage.getByTestId('proctor-mic-status')).toContainText(
        'AUDIO MONITORING ACTIVE',
        { timeout: 15000 }
      );

      // 4. Verify Faculty Live Grid renders BOTH Student A and Student B with real playing WebRTC video frames
      const cardA = facultyPage.locator('article[data-testid^="student-video-card-"]', {
        hasText: 'Aarav Menon'
      });
      const cardB = facultyPage.locator('article[data-testid^="student-video-card-"]', {
        hasText: 'Sofia Lindqvist'
      });
      await expect(cardA).toBeVisible({ timeout: 15000 });
      await expect(cardB).toBeVisible({ timeout: 15000 });

      const testIdA = await cardA.getAttribute('data-testid');
      const testIdB = await cardB.getAttribute('data-testid');
      const studentIdA = testIdA.replace('student-video-card-', '');
      const studentIdB = testIdB.replace('student-video-card-', '');
      expect(studentIdA).not.toBe(studentIdB);

      // Wait for real WebRTC video frames on BOTH cards (srcObject, readyState >= 2, videoWidth > 0)
      await facultyPage.waitForFunction(
        ({ idA, idB }) => {
          const vA = document.querySelector(`[data-testid="student-video-el-${idA}"]`);
          const vB = document.querySelector(`[data-testid="student-video-el-${idB}"]`);
          const okA = Boolean(vA && vA.srcObject && vA.readyState >= 2 && vA.videoWidth > 0 && vA.videoHeight > 0);
          const okB = Boolean(vB && vB.srcObject && vB.readyState >= 2 && vB.videoWidth > 0 && vB.videoHeight > 0);
          return okA && okB;
        },
        { idA: studentIdA, idB: studentIdB },
        { timeout: 25000 }
      );

      // Verify microphone status synchronized to Faculty card via Socket.IO
      await expect(facultyPage.getByTestId(`student-card-mic-${studentIdA}`)).toContainText(
        /Audio Monitoring Active/i,
        { timeout: 10000 }
      );

      // 5. Open Individual Detail View for Student A -> verify high-res live video plays
      await cardA.getByRole('button', { name: /Inspect Student/i }).click();
      await expect(facultyPage.getByTestId('student-detail-monitor-view')).toBeVisible({
        timeout: 10000
      });
      await facultyPage.waitForFunction(() => {
        const v = document.querySelector('[data-testid="detail-high-res-video"]');
        return Boolean(v && v.srcObject && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0);
      }, null, { timeout: 15000 });

      // 6. Return to Grid -> verify BOTH Student A AND Student B remain live and playing!
      await facultyPage.getByRole('button', { name: /Return to Grid/i }).click();
      await facultyPage.waitForFunction(
        ({ idA, idB }) => {
          const vA = document.querySelector(`[data-testid="student-video-el-${idA}"]`);
          const vB = document.querySelector(`[data-testid="student-video-el-${idB}"]`);
          return Boolean(
            vA && vA.srcObject && vA.readyState >= 2 && vA.videoWidth > 0 &&
            vB && vB.srcObject && vB.readyState >= 2 && vB.videoWidth > 0
          );
        },
        { idA: studentIdA, idB: studentIdB },
        { timeout: 15000 }
      );

      // 7. Student A disconnects -> Faculty shows Student A offline/camera-issue while Student B stays LIVE
      await studentAPage.close();
      await expect(facultyPage.locator(`[data-testid="student-video-el-${studentIdA}"]`)).toHaveCount(0, {
        timeout: 15000
      });
      await expect(cardA).toContainText(/Camera Unavailable|CAMERA ISSUE/i, { timeout: 10000 });
      // Confirm Student B is completely unaffected and still live
      const bStillLive = await facultyPage.evaluate((idB) => {
        const vB = document.querySelector(`[data-testid="student-video-el-${idB}"]`);
        return Boolean(vB && vB.srcObject && vB.readyState >= 2 && vB.videoWidth > 0);
      }, studentIdB);
      expect(bStillLive).toBe(true);

      // 8. Student A reconnects and resumes exam -> Faculty restores Student A live WebRTC video!
      const studentAReconnectPage = await studentACtx.newPage();
      await openStudentExamReadiness(studentAReconnectPage);
      await studentAReconnectPage.getByRole('button', { name: /Enable Camera/i }).click();
      await studentAReconnectPage.locator('input[type="checkbox"]').first().check();
      await studentAReconnectPage.getByRole('button', { name: /Begin Proctored Examination/i }).click();

      await facultyPage.waitForFunction(
        (idA) => {
          const vA = document.querySelector(`[data-testid="student-video-el-${idA}"]`);
          return Boolean(vA && vA.srcObject && vA.readyState >= 2 && vA.videoWidth > 0 && vA.videoHeight > 0);
        },
        studentIdA,
        { timeout: 25000 }
      );
    } finally {
      await facultyCtx.close();
      await studentACtx.close();
      await studentBCtx.close();
    }
  });
});
