import { test, expect } from '@playwright/test';

async function loginThroughUI(page, email, password) {
  await page.goto('/login');
  await page.fill('#auth-email', email);
  await page.fill('#auth-password', password);
  await page.click('button[type="submit"]');
}

test.describe('NSAFEE End-to-End Browser Verification (Admin, Faculty, Student & Proctoring)', () => {
  test('Admin workflow: login, dashboard KPIs, users management, and academics view', async ({ page }) => {
    await loginThroughUI(page, 'admin@nsafee.edu', 'Admin@1234');
    await expect(page).toHaveURL(/\/admin\/dashboard/);
    await expect(page.getByRole('heading', { name: 'Administration Overview' })).toBeVisible();

    await page.getByRole('link', { name: 'Users & Roles', exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/users/);
    await expect(page.getByText('Prof. Marcus Sterling')).toBeVisible();

    await page.getByRole('link', { name: 'Academics', exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/academics/);
    await expect(page.getByText('Computer Science & Engineering')).toBeVisible();

    await page.getByRole('button', { name: 'Sign Out' }).click();
    await expect(page).toHaveURL(/\/login/);
  });

  test('Faculty workflow: dashboard, question bank, exams, live monitoring, and RBAC boundary', async ({ page }) => {
    await loginThroughUI(page, 'faculty@nsafee.edu', 'Faculty@1234');
    await expect(page).toHaveURL(/\/faculty\/dashboard/);
    await expect(page.getByRole('heading', { name: 'Faculty Dashboard' })).toBeVisible();

    // Verify Faculty cannot visit Admin-only route
    await page.goto('/admin/users');
    await expect(page).toHaveURL(/\/unauthorized/);
    await expect(page.getByText('Access Restricted')).toBeVisible();

    await page.goto('/faculty/questions');
    await expect(page.getByText(/AVL tree/i)).toBeVisible();

    await page.goto('/faculty/exams');
    await expect(page.getByText('CS301 Mid-Semester Assessment')).toBeVisible();

    await page.goto('/faculty/monitoring');
    await expect(page.getByRole('heading', { name: /Live Proctoring Monitor/i })).toBeVisible();
  });

  test('Student workflow: exam readiness consent, live proctored exam, autosave, and final submission', async ({ page }) => {
    await loginThroughUI(page, 'student@nsafee.edu', 'Student@1234');
    await expect(page).toHaveURL(/\/student\/dashboard/);

    await page.getByRole('link', { name: 'Examinations', exact: true }).click();
    await expect(page).toHaveURL(/\/student\/exams/);
    await expect(page.getByText('CS301 Mid-Semester Assessment')).toBeVisible();

    await page.getByRole('button', { name: /Start Readiness Check|Resume Examination/i }).click();
    await expect(page).toHaveURL(/\/student\/exams\/.*\/take/);

    // Complete readiness & consent
    await expect(page.getByText(/PRE-EXAM READINESS & CONSENT/i)).toBeVisible();
    await page.locator('input[type="checkbox"]').check();
    await page.getByRole('button', { name: /Begin Proctored Examination/i }).click();

    // Live exam interface renders question 1 and server timer
    await expect(page.getByText(/Question 1 of 4/i)).toBeVisible();
    await page.getByText('O(log n)').click();
    await page.getByRole('button', { name: 'Submit Exam' }).click();

    // Confirm modal submission
    await expect(page.getByText('Submit Examination Attempt')).toBeVisible();
    await page.getByRole('button', { name: 'Submit Final Attempt' }).click();

    await expect(page.getByRole('heading', { name: 'Examination Submitted' })).toBeVisible();
  });

  test('Coding Arena workflow: isolated runtime selector, Run & Submit evaluation verdict, and Leaderboard/Analytics tabs', async ({ page }) => {
    await loginThroughUI(page, 'student@nsafee.edu', 'Student@1234');
    await expect(page).toHaveURL(/\/student\/dashboard/);

    await page.getByRole('link', { name: 'Coding Arena', exact: true }).click();
    await expect(page).toHaveURL(/\/coding/);
    await expect(page.getByRole('heading', { name: 'Coding Arena' })).toBeVisible();
    await expect(page.getByText('Two Sum Index Pair').first()).toBeVisible();

    // Verify dynamic runtime selector exposes installed languages (JS, Python, C, C++) and omits unavailable Java
    const langSelect = page.getByLabel('Programming Language');
    await expect(langSelect).toBeVisible();
    await expect(langSelect.locator('option[value="javascript"]')).toHaveCount(1);
    await expect(langSelect.locator('option[value="python"]')).toHaveCount(1);
    await expect(langSelect.locator('option[value="cpp"]')).toHaveCount(1);
    await expect(langSelect.locator('option[value="java"]')).toHaveCount(0);

    // Run starter template against isolated out-of-process worker
    await page.getByRole('button', { name: 'Run Code' }).click();
    await expect(page.getByText(/Case #1/i)).toBeVisible({ timeout: 15000 });

    // Submit full solution and verify verdict + persisted submission count
    await page.getByRole('button', { name: 'Submit' }).click();
    await expect(page.getByText(/Submissions \(1\)/i)).toBeVisible({ timeout: 15000 });

    // Verify Leaderboard and My Analytics tabs render real persisted data
    await page.getByRole('button', { name: 'Leaderboard' }).click();
    await expect(page.getByRole('heading', { name: 'Coding Arena Leaderboard' })).toBeVisible();

    await page.getByRole('button', { name: 'My Analytics' }).click();
    await expect(page.getByText('Problems Solved')).toBeVisible();
  });

  test('Admin Bulk CSV User Import and Forgot Password recovery workflow', async ({ page }) => {
    await loginThroughUI(page, 'admin@nsafee.edu', 'Admin@1234');
    await expect(page).toHaveURL(/\/admin\/dashboard/);

    await page.getByRole('link', { name: 'Users & Roles', exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/users/);

    // Open Bulk CSV Import panel and import a new student
    await page.getByRole('button', { name: 'Bulk CSV Import' }).click();
    const csvInput = page.locator('textarea');
    await csvInput.fill(
      'name,email,role,rollNumber,academicYear,batch,section\nE2E Imported Student,e2e.imported@nsafee.edu,STUDENT,CSE-E2E-99,2026,2026,B'
    );
    await page.getByRole('button', { name: 'Run Import' }).click();

    // Newly imported student should appear in the live directory table
    await expect(page.locator('table').getByText('E2E Imported Student')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('table').getByText('e2e.imported@nsafee.edu')).toBeVisible();

    // Sign out and verify Forgot Password reset workflow on the login screen
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await expect(page).toHaveURL(/\/login/);

    await page.getByRole('button', { name: 'Forgot password?' }).click();
    await expect(page.getByRole('heading', { name: 'Reset Password' })).toBeVisible();
    await page.fill('#auth-email', 'e2e.imported@nsafee.edu');
    await page.getByRole('button', { name: 'Request Reset Token' }).click();

    // In non-production E2E server, devResetToken populates the reset form automatically
    await expect(page.locator('#auth-reset-token')).toBeVisible({ timeout: 10000 });
    await page.fill('#auth-new-password', 'ResetPass@2026!');
    await page.getByRole('button', { name: 'Confirm New Password' }).click();

    // Returns to Sign In mode cleanly and accepts the newly reset password
    await expect(page.getByRole('heading', { name: 'Sign In to NSAFEE' })).toBeVisible();
    await page.fill('#auth-email', 'e2e.imported@nsafee.edu');
    await page.fill('#auth-password', 'ResetPass@2026!');
    await page.click('button[type="submit"]');
    await expect(page).toHaveURL(/\/student\/dashboard/);
  });

  test('Unified Hybrid Assessment workflow: Faculty designs Quiz + Coding exam, previews, deploys, and Student executes coding task', async ({ page }) => {
    const hybridTitle = 'CS301 Unified Hybrid E2E Assessment';

    // 1. Faculty logs in and navigates to Unified Assessment Designer
    await loginThroughUI(page, 'faculty@nsafee.edu', 'Faculty@1234');
    await expect(page).toHaveURL(/\/faculty\/dashboard/);
    await page.goto('/faculty/exams');
    await expect(page.getByRole('heading', { name: 'Unified Assessment Designer' })).toBeVisible();

    // Fill assessment title
    await page.getByPlaceholder(/Mid-Semester Theory & Coding Assessment/i).fill(hybridTitle);

    // Add first Quiz question from Quiz Engine bank
    await expect(page.getByText('Quiz Engine Question Bank')).toBeVisible();
    await page.getByRole('button', { name: '+ Add' }).first().click();
    await expect(page.getByText(/Unified Task Stack \(1 tasks/i)).toBeVisible();

    // Switch to Code Engine and add Two Sum Index Pair
    await page.getByRole('button', { name: /Code Engine/i }).click();
    await expect(page.getByText('Code Engine Problem Bank')).toBeVisible();
    await expect(page.getByText('Two Sum Index Pair')).toBeVisible();
    await page.getByRole('button', { name: '+ Add' }).first().click();
    await expect(page.getByText(/Unified Task Stack \(2 tasks/i)).toBeVisible();

    // Save draft and verify Student-Safe Preview strips hidden tests
    await page.getByRole('button', { name: 'Save Draft' }).click();
    await expect(page.getByRole('button', { name: 'Deploy Assessment' })).toBeVisible({ timeout: 10000 });

    await page.getByRole('button', { name: 'Preview', exact: true }).first().click();
    await expect(page.getByText('Student-Safe Assessment Preview')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Verified Stripped')).toBeVisible();
    await page.getByRole('button', { name: 'Close preview' }).click();

    // Deploy Assessment through confirmation modal
    await page.getByRole('button', { name: 'Deploy Assessment' }).click();
    await expect(page.getByRole('heading', { name: 'Deploy Assessment' })).toBeVisible();
    await page.getByRole('button', { name: 'Confirm & Deploy' }).click();
    await expect(page.getByText(hybridTitle).first()).toBeVisible({ timeout: 10000 });

    // Sign out Faculty
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await expect(page).toHaveURL(/\/login/);

    // 2. Student logs in and launches the newly deployed hybrid assessment
    await loginThroughUI(page, 'student@nsafee.edu', 'Student@1234');
    await expect(page).toHaveURL(/\/student\/dashboard/);
    await page.getByRole('link', { name: 'Examinations', exact: true }).click();
    await expect(page).toHaveURL(/\/student\/exams/);
    await expect(page.getByText(hybridTitle)).toBeVisible({ timeout: 10000 });

    const hybridCard = page.locator('div', { hasText: hybridTitle }).filter({ has: page.getByRole('button', { name: /Start Readiness Check|Resume Examination/i }) }).last();
    await hybridCard.getByRole('button', { name: /Start Readiness Check|Resume Examination/i }).click();
    await expect(page).toHaveURL(/\/student\/exams\/.*\/take/);

    // Verify readiness screen displays both quiz + coding counts and transparent security mode
    await expect(page.getByText(/1 quiz \+ 1 coding/i)).toBeVisible();
    await expect(page.getByText(/Standard Browser Monitoring/i)).toBeVisible();
    await page.locator('input[type="checkbox"]').check();
    await page.getByRole('button', { name: /Begin Proctored Examination/i }).click();

    // Verify NSAFE Browser header, progress bar, and Floating Live AI Monitoring panel (including Audio & Biometrics)
    await expect(page.getByText('NSAFE Browser')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Exam Environment: ACTIVE LOCKDOWN')).toBeVisible();
    await expect(page.getByText('LIVE AI MONITORING')).toBeVisible();
    await expect(page.getByLabel('Live AI Monitoring Panel').getByText('AUDIO')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Violations: 0' })).toBeVisible();

    // Headless Chromium's synthetic fake camera has no human face, so BlazeFace/temporalEngine legitimately emits
    // a non-violation CAMERA ENVIRONMENT WARNING or PRESENCE INDICATOR after 5s; auto-acknowledge it without touching VIOLATION DETECTED
    await page.addLocatorHandler(
      page.getByRole('dialog', { name: /CAMERA ENVIRONMENT WARNING|PRESENCE INDICATOR/i }),
      async (dialog) => {
        await dialog.getByRole('button', { name: 'I UNDERSTAND' }).click();
      }
    );

    // Navigate to Coding Task C2 in unified task palette
    await expect(page.getByRole('button', { name: 'C2' })).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: 'C2' }).click();
    await expect(page.getByText('CODE TASK 1')).toBeVisible();
    await expect(page.getByText(/Task 2 of 2 · CODING/i)).toBeVisible();
    await expect(page.getByText('Two Sum Index Pair')).toBeVisible();
    await expect(page.getByText('COMPILER TERMINAL')).toBeVisible();
    await expect(page.getByText(/Terminal Idle/i)).toBeVisible();

    // Execute RUN CODE (must not consume submission count) and then Submit Solution
    await page.getByRole('button', { name: 'RUN CODE' }).click();
    await expect(page.getByText(/Verdict:/i)).toBeVisible({ timeout: 15000 });

    await page.getByRole('button', { name: 'Submit Solution' }).click();
    await expect(page.getByText(/Submissions: 1 \//i)).toBeVisible({ timeout: 15000 });

    // Trigger a real browser clipboard copy event while copy/paste is restricted -> verify centered ViolationModal
    await page.evaluate(() => {
      document.dispatchEvent(new Event('copy', { bubbles: true, cancelable: true }));
    });
    const violationDialog = page.getByRole('dialog');
    await expect(violationDialog).toBeVisible({ timeout: 10000 });
    await expect(violationDialog.getByText('VIOLATION DETECTED')).toBeVisible();
    await expect(violationDialog.getByText('COPY ATTEMPT BLOCKED')).toBeVisible();
    await expect(violationDialog.getByText('TYPE: COPY_ATTEMPT')).toBeVisible();
    await expect(violationDialog.getByText(/Severity:/i)).toBeVisible();
    await violationDialog.getByRole('button', { name: 'I UNDERSTAND' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Header counter updates dynamically and opens transparent monitoring history modal showing acknowledged event
    await expect(page.getByRole('button', { name: 'Violations: 1' })).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: 'Violations: 1' }).click();
    await expect(page.getByText('EXAMINATION MONITORING LOG')).toBeVisible();
    await expect(page.getByText(/Acknowledged/i).first()).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: 'Close monitoring log' }).click();

    // Submit Final Examination via prominent green SUBMIT EXAM button
    await page.getByRole('button', { name: 'SUBMIT EXAM' }).click();
    await expect(page.getByText('Submit Examination Attempt')).toBeVisible();
    await page.getByRole('button', { name: 'Submit Final Attempt' }).click();
    await expect(page.getByRole('heading', { name: 'Examination Submitted' })).toBeVisible({ timeout: 10000 });

    // 3. Faculty inspects Live Proctoring Monitor, filters by event type, and dismisses a false positive in Event Timeline
    await page.context().clearCookies();
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    await loginThroughUI(page, 'faculty@nsafee.edu', 'Faculty@1234');
    await expect(page).toHaveURL(/\/faculty\/dashboard/);
    await page.goto('/faculty/monitoring');
    await expect(page.getByRole('heading', { name: /Live Proctoring Monitor/i })).toBeVisible();

    // Select the newly created hybrid assessment in the exam monitor selector
    const examSelect = page.getByLabel('Select examination to monitor');
    await expect(examSelect).toBeVisible({ timeout: 10000 });
    const targetOptionValue = await examSelect.evaluate((sel, title) => {
      const opt = [...sel.options].find((o) => o.text.includes(title));
      return opt ? opt.value : '';
    }, hybridTitle);
    expect(targetOptionValue).toBeTruthy();
    await examSelect.selectOption(targetOptionValue);

    // Filter students by COPY_ATTEMPT recorded above and inspect candidate session
    await page.getByLabel('Filter by event type').selectOption('COPY_ATTEMPT');
    await expect(page.getByRole('button', { name: 'Inspect Student' }).first()).toBeVisible({ timeout: 10000 });

    // Inspect student detail view and verify student acknowledgement + dismiss COPY_ATTEMPT as false positive -> risk recalculates
    await page.getByRole('button', { name: 'Inspect Student' }).first().click();
    await expect(page.getByTestId('student-detail-monitor-view')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(/Signal Group Breakdown/i)).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(/Student Acknowledged/i).first()).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: 'Dismiss False Positive' }).first().click();
    await expect(page.getByText(/Dismissed False Positive/i).first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(/Dismissed: 1/i)).toBeVisible({ timeout: 10000 });
  });

  test('Multi-Student Live Video Proctoring Dashboard: real concurrent WebRTC streams, alerts, detail inspection, notes, and submit teardown', async ({
    browser,
    request
  }) => {
    test.setTimeout(90000);

    // 1. Setup a dedicated active exam via standalone API request fixture (no cookie bleed into browser contexts)
    const facLogin = await request.post('/api/auth/login', {
      data: { email: 'faculty@nsafee.edu', password: 'Faculty@1234' }
    });
    expect(facLogin.status()).toBe(200);
    const facToken = (await facLogin.json()).accessToken;

    const subjRes = await request.get('/api/academics/subjects', {
      headers: { Authorization: `Bearer ${facToken}` }
    });
    expect(subjRes.status()).toBe(200);
    const cs301 = ((await subjRes.json()).subjects || []).find((s) => s.code === 'CS301');
    expect(cs301).toBeTruthy();

    const qRes = await request.get('/api/questions', {
      headers: { Authorization: `Bearer ${facToken}` }
    });
    expect(qRes.status()).toBe(200);
    const cs301Question = ((await qRes.json()).questions || []).find(
      (q) => String(q.subjectId?._id || q.subjectId) === String(cs301._id)
    );
    expect(cs301Question).toBeTruthy();

    const now = Date.now();
    const createExam = await request.post('/api/exams', {
      headers: { Authorization: `Bearer ${facToken}` },
      data: {
        title: 'CS301 Live Multi-Student Video E2E Exam',
        subjectId: String(cs301._id),
        assessmentType: 'QUIZ',
        startTime: new Date(now - 5 * 60 * 1000).toISOString(),
        endTime: new Date(now + 60 * 60 * 1000).toISOString(),
        durationMinutes: 45,
        passingMarks: 1,
        questions: [{ questionId: String(cs301Question._id), order: 1 }],
        proctoringConfig: { enabled: true, requireCamera: true }
      }
    });
    expect(createExam.status()).toBe(201);
    const examId = String((await createExam.json()).exam._id);

    const deployRes = await request.post(`/api/exams/${examId}/deploy`, {
      headers: { Authorization: `Bearer ${facToken}` },
      data: { assignAllEnrolled: true }
    });
    expect(deployRes.status()).toBe(200);

    const liveRes = await request.post(`/api/exams/${examId}/transition`, {
      headers: { Authorization: `Bearer ${facToken}` },
      data: { nextStatus: 'IN_PROGRESS' }
    });
    expect(liveRes.status()).toBe(200);

    // Fetch student IDs for targeted testid assertions
    const rosterSeed = await request.get(`/api/proctoring/exams/${examId}/roster`, {
      headers: { Authorization: `Bearer ${facToken}` }
    });
    expect(rosterSeed.status()).toBe(200);
    const rosterStudents = (await rosterSeed.json()).students || [];
    const stu1Info = rosterStudents.find((s) => s.email === 'student@nsafee.edu');
    const stu2Info = rosterStudents.find((s) => s.email === 'sofia.student@nsafee.edu');
    expect(stu1Info).toBeTruthy();
    expect(stu2Info).toBeTruthy();

    const facultyCtx = await browser.newContext();
    const stu1Ctx = await browser.newContext({ permissions: ['camera'] });
    const stu2Ctx = await browser.newContext({ permissions: ['camera'] });

    let stu1Closed = false;

    try {
      const facultyPage = await facultyCtx.newPage();
      const stu1Page = await stu1Ctx.newPage();
      const stu2Page = await stu2Ctx.newPage();

      for (const sp of [stu1Page, stu2Page]) {
        await sp.addLocatorHandler(
          sp.getByRole('dialog', { name: /CAMERA ENVIRONMENT WARNING|PRESENCE INDICATOR/i }),
          async (dialog) => {
            await dialog.getByRole('button', { name: 'I UNDERSTAND' }).click();
          }
        );
      }

      // 2. Both Student 1 and Student 2 log in and start the live proctored examination
      await Promise.all([
        loginThroughUI(stu1Page, 'student@nsafee.edu', 'Student@1234'),
        loginThroughUI(stu2Page, 'sofia.student@nsafee.edu', 'Student@1234')
      ]);
      await Promise.all([
        expect(stu1Page).toHaveURL(/\/student\/dashboard/),
        expect(stu2Page).toHaveURL(/\/student\/dashboard/)
      ]);

      await Promise.all([
        stu1Page.goto(`/student/exams/${examId}/take`),
        stu2Page.goto(`/student/exams/${examId}/take`)
      ]);

      for (const sp of [stu1Page, stu2Page]) {
        await expect(sp.getByText(/PRE-EXAM READINESS & CONSENT/i)).toBeVisible({ timeout: 10000 });
        await sp.locator('input[type="checkbox"]').check();
        await sp.getByRole('button', { name: /Begin Proctored Examination/i }).click();
        await expect(sp.getByText(/LIVE PROCTOR FEED/i)).toBeVisible({ timeout: 15000 });
      }

      // 3. Faculty opens Live Proctoring Dashboard for this exam and verifies real concurrent WebRTC video streams
      await loginThroughUI(facultyPage, 'faculty@nsafee.edu', 'Faculty@1234');
      await expect(facultyPage).toHaveURL(/\/faculty\/dashboard/);
      await facultyPage.goto(`/faculty/monitoring/${examId}`);
      await expect(facultyPage.getByTestId('live-connection-badge')).toHaveText(/LIVE CONNECTED/i, {
        timeout: 15000
      });

      const stu1Video = facultyPage.getByTestId(`student-video-el-${stu1Info.studentId}`);
      const stu2Video = facultyPage.getByTestId(`student-video-el-${stu2Info.studentId}`);
      await expect(stu1Video).toBeVisible({ timeout: 20000 });
      await expect(stu2Video).toBeVisible({ timeout: 20000 });

      // Assert genuine decoded WebRTC video frames (videoWidth > 0 && videoHeight > 0 && readyState >= 2)
      await expect
        .poll(
          async () =>
            stu1Video.evaluate((v) => v.videoWidth > 0 && v.videoHeight > 0 && v.readyState >= 2),
          { timeout: 20000 }
        )
        .toBe(true);
      await expect
        .poll(
          async () =>
            stu2Video.evaluate((v) => v.videoWidth > 0 && v.videoHeight > 0 && v.readyState >= 2),
          { timeout: 20000 }
        )
        .toBe(true);

      // 4. Test responsive multi-column layout switcher
      await facultyPage.getByRole('button', { name: '2 cols' }).click();
      await facultyPage.getByRole('button', { name: '4 cols' }).click();

      // 5. Student 1 triggers a copy restriction -> Faculty sees real-time alert update on Student 1's card
      await stu1Page.evaluate(() => {
        document.dispatchEvent(new Event('copy', { bubbles: true, cancelable: true }));
      });
      const stu1Card = facultyPage.getByTestId(`student-video-card-${stu1Info.studentId}`);
      await expect(stu1Card.getByText(/Copy Attempt/i)).toBeVisible({ timeout: 15000 });

      // 6. Faculty opens Individual Student Detail Monitoring View, verifies high-res live feed + audited note
      await stu1Card.getByRole('button', { name: 'Inspect Student' }).click();
      await expect(facultyPage.getByTestId('student-detail-monitor-view')).toBeVisible({
        timeout: 10000
      });
      const detailVideo = facultyPage.getByTestId('detail-high-res-video');
      await expect(detailVideo).toBeVisible({ timeout: 15000 });
      await expect
        .poll(
          async () =>
            detailVideo.evaluate((v) => v.videoWidth > 0 && v.videoHeight > 0 && v.readyState >= 2),
          { timeout: 15000 }
        )
        .toBe(true);

      const noteInput = facultyPage.getByPlaceholder(/Record an audited observation note/i);
      await noteInput.fill('Live E2E inspection verified candidate camera stream and copy alert.');
      await facultyPage.getByRole('button', { name: 'Add Note' }).click();
      await expect(
        facultyPage.getByText('Live E2E inspection verified candidate camera stream and copy alert.')
      ).toBeVisible({ timeout: 10000 });

      await facultyPage.getByRole('button', { name: 'Return to Grid' }).click();
      await expect(facultyPage.getByTestId('live-video-grid')).toBeVisible();

      // 7. Student 1 submits examination -> live stream closes cleanly while Student 2 stays LIVE
      await stu1Page.getByRole('button', { name: 'I UNDERSTAND' }).click().catch(() => {});
      await stu1Page.getByRole('button', { name: /Submit Exam/i }).click();
      await stu1Page.getByRole('button', { name: 'Submit Final Attempt' }).click();
      await expect(stu1Page.getByRole('heading', { name: 'Examination Submitted' })).toBeVisible({
        timeout: 15000
      });
      await stu1Ctx.close();
      stu1Closed = true;

      await expect(stu1Card.getByText(/Exam Submitted/i)).toBeVisible({ timeout: 15000 });
      await expect(stu1Video).toHaveCount(0);
      await expect(stu2Video).toBeVisible();
      const stu2StillPlaying = await stu2Video.evaluate((v) => v.videoWidth > 0 && v.readyState >= 2);
      expect(stu2StillPlaying).toBe(true);
    } finally {
      await facultyCtx.close().catch(() => {});
      if (!stu1Closed) await stu1Ctx.close().catch(() => {});
      await stu2Ctx.close().catch(() => {});
    }
  });
});

