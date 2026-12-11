import { test, expect } from '@playwright/test';

async function loginUI(page, email, password, expectedPathPart) {
  await page.goto('/login');
  await page.getByLabel(/Email/i).fill(email);
  await page.getByLabel(/Password/i).fill(password);
  await page.locator('form button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname.includes(expectedPathPart), { timeout: 15000 });
}

async function waitForLiveRemoteVideo(page, timeoutMs = 20000) {
  await page.waitForFunction(
    () => {
      const video = document.querySelector('[data-testid="viva-remote-video"]');
      if (!video || !video.srcObject) return false;
      const stream = video.srcObject;
      const videoLive = stream.getVideoTracks().some((t) => t.readyState === 'live');
      const audioLive = stream.getAudioTracks().some((t) => t.readyState === 'live');
      return videoLive && audioLive && video.videoWidth > 0 && video.videoHeight > 0;
    },
    { timeout: timeoutMs }
  );
}

test.describe('NSAFEE Two-Way Live Video Viva — Real Two-Browser WebRTC System E2E', () => {
  test.setTimeout(90000);

  test('establishes genuine two-way WebRTC video & audio between Faculty and Student, syncs controls, recovers on refresh, blocks intruder, and completes evaluation privately', async ({
    browser
  }) => {
    const facultyContext = await browser.newContext({
      permissions: ['camera', 'microphone']
    });
    const studentContext = await browser.newContext({
      permissions: ['camera', 'microphone']
    });
    const intruderContext = await browser.newContext({
      permissions: ['camera', 'microphone']
    });

    const facultyPage = await facultyContext.newPage();
    const studentPage = await studentContext.newPage();
    const intruderPage = await intruderContext.newPage();

    try {
      // 1. Faculty logs in and schedules + enters a Live Video Viva room
      await loginUI(facultyPage, 'faculty@nsafee.edu', 'Faculty@1234', '/faculty/dashboard');
      await facultyPage.goto('/faculty/viva');
      await facultyPage.waitForSelector('#live-viva-sub');

      // Select CS301 and Aarav Menon (student@nsafee.edu)
      const subjectOptions = await facultyPage.locator('#live-viva-sub option').allInnerTexts();
      const cs301Option = subjectOptions.find((t) => t.includes('CS301'));
      expect(cs301Option).toBeTruthy();
      await facultyPage.selectOption('#live-viva-sub', { label: cs301Option });

      await facultyPage.waitForFunction(() => {
        const sel = document.querySelector('#live-viva-student');
        return sel && Array.from(sel.options).some((o) => o.text.includes('Aarav Menon'));
      });
      const studentOptions = await facultyPage.locator('#live-viva-student option').allInnerTexts();
      const aaravOption = studentOptions.find((t) => t.includes('Aarav Menon'));
      await facultyPage.selectOption('#live-viva-student', { label: aaravOption });

      await facultyPage.fill('#live-viva-title', 'E2E Two-Way Live WebRTC Viva');
      await facultyPage.fill('#live-viva-topics', 'AVL Trees, Graph Algorithms');
      await facultyPage.click('[data-testid="start-live-viva-btn"]');

      await facultyPage.waitForURL(/\/faculty\/viva\/room\/[a-f0-9]+/i, { timeout: 15000 });
      const roomUrl = facultyPage.url();
      const vivaId = roomUrl.split('/').pop();
      expect(vivaId).toBeTruthy();

      // Faculty completes Pre-Join device check and enters Live Room
      await facultyPage.waitForSelector('[data-testid="viva-prejoin-btn"]');
      await facultyPage.click('[data-testid="viva-prejoin-btn"]');
      await facultyPage.waitForSelector('[data-testid="viva-faculty-panel"]');

      // 2. Student logs in (separate browser context), sees Live Viva, completes Pre-Join & joins room
      await loginUI(studentPage, 'student@nsafee.edu', 'Student@1234', '/student/dashboard');
      await studentPage.goto('/student/viva');
      await studentPage.waitForSelector(`[data-testid="student-join-viva-${vivaId}"]`);
      await studentPage.click(`[data-testid="student-join-viva-${vivaId}"]`);
      await studentPage.waitForURL(`/student/viva/room/${vivaId}`);

      await studentPage.waitForSelector('[data-testid="viva-prejoin-btn"]');
      await studentPage.click('[data-testid="viva-prejoin-btn"]');
      await studentPage.waitForSelector('[data-testid="viva-student-panel"]');

      // 3. Verify REAL two-way WebRTC video AND audio streams on BOTH Faculty and Student pages
      await Promise.all([
        waitForLiveRemoteVideo(facultyPage, 25000),
        waitForLiveRemoteVideo(studentPage, 25000)
      ]);

      // Verify Student NEVER sees Faculty-only panel
      expect(await studentPage.locator('[data-testid="viva-faculty-panel"]').count()).toBe(0);

      // 4. Verify live Mic & Camera toggle sync from Student -> Faculty
      await studentPage.click('[data-testid="viva-toggle-mic"]');
      await facultyPage.waitForSelector('[data-testid="remote-mic-muted"]', { timeout: 8000 });

      await studentPage.click('[data-testid="viva-toggle-cam"]');
      await facultyPage.waitForSelector('[data-testid="remote-cam-off"]', { timeout: 8000 });

      // Re-enable Student mic & camera
      await studentPage.click('[data-testid="viva-toggle-mic"]');
      await studentPage.click('[data-testid="viva-toggle-cam"]');
      await expect(facultyPage.locator('[data-testid="remote-mic-muted"]')).toHaveCount(0);
      await expect(facultyPage.locator('[data-testid="remote-cam-off"]')).toHaveCount(0);

      // 5. Accidental page refresh reconnection recovery
      await studentPage.reload();
      await studentPage.waitForSelector('[data-testid="viva-prejoin-btn"]');
      await studentPage.click('[data-testid="viva-prejoin-btn"]');
      await Promise.all([
        waitForLiveRemoteVideo(facultyPage, 25000),
        waitForLiveRemoteVideo(studentPage, 25000)
      ]);

      // 6. Unauthorized third student is blocked from joining the viva room
      await loginUI(intruderPage, 'sofia.student@nsafee.edu', 'Student@1234', '/student/dashboard');
      await intruderPage.goto(`/student/viva/room/${vivaId}`);
      await intruderPage.waitForSelector('[data-testid="viva-access-error"]', { timeout: 10000 });
      expect(await intruderPage.locator('[data-testid="viva-remote-video"]').count()).toBe(0);

      // 7. Faculty saves private evaluation notes, submits official marks & ends viva
      await facultyPage.click('[data-testid="faculty-tab-evaluate"]');
      await facultyPage.fill('[data-testid="viva-private-notes"]', 'PRIVATE_EXAMINER_NOTE_DO_NOT_LEAK_777');
      await facultyPage.fill('[data-testid="viva-final-score"]', '37');
      await facultyPage.fill('[data-testid="viva-faculty-remarks"]', 'Excellent live viva defense.');
      await facultyPage.click('[data-testid="viva-submit-eval-btn"]');

      // Both Faculty and Student transition cleanly to completed state
      await facultyPage.waitForSelector('[data-testid="viva-ended-heading"]', { timeout: 12000 });
      await studentPage.waitForSelector('[data-testid="viva-ended-heading"]', { timeout: 12000 });
      await studentPage.waitForSelector('[data-testid="student-published-score"]', { timeout: 12000 });

      const studentBodyText = await studentPage.locator('body').innerText();
      expect(studentBodyText).toContain('37 / 40');
      expect(studentBodyText).toContain('Excellent live viva defense.');
      expect(studentBodyText).not.toContain('PRIVATE_EXAMINER_NOTE_DO_NOT_LEAK_777');
    } finally {
      await facultyContext.close();
      await studentContext.close();
      await intruderContext.close();
    }
  });
});
