import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import Department from '../models/Department.js';
import Course from '../models/Course.js';
import Subject from '../models/Subject.js';
import FacultyAssignment from '../models/FacultyAssignment.js';
import Enrollment from '../models/Enrollment.js';
import Question from '../models/Question.js';
import Examination from '../models/Examination.js';
import ExamAssignment from '../models/ExamAssignment.js';
import SystemSettings from '../models/SystemSettings.js';
import AcademicResource from '../models/AcademicResource.js';
import ResourceChunk from '../models/ResourceChunk.js';
import Notification from '../models/Notification.js';
import CodingProblem from '../models/CodingProblem.js';
import QuestionPaperTemplate from '../models/QuestionPaperTemplate.js';

async function ensureDefaultTemplates(adminId = null) {
  const count = await QuestionPaperTemplate.countDocuments();
  if (count > 0) return;
  await QuestionPaperTemplate.insertMany([
    {
      code: 'UNI-SEE-STD',
      name: 'University Standard SEE Fixed Template',
      description:
        'Official institutional Semester End Examination template with structured sections, internal OR choices, dynamic numbering, Bloom tags, and page footer.',
      institutionName: 'Bangalore Institute of Technology — NSAFEE Autonomous Exam Board',
      departmentName: 'Department of Computer Science & Engineering / MCA',
      headerSubtitle: 'Autonomous Institution — Examination Cell',
      defaultAcademicYear: '2025-2026',
      defaultExamTitle: 'Semester End Examination (SEE)',
      defaultInstructions:
        '1. Answer ALL sections carefully.\n2. Figures to the right indicate full marks.\n3. Where internal choice (OR) is provided, answer any ONE alternative from the pair.\n4. Draw neat diagrams and show intermediate steps wherever necessary.',
      footerText: 'NSAFEE Examination Cell • Official Institutional Question Paper',
      showPageNumbers: true,
      showBloomTags: true,
      showModuleTags: true,
      numberingStyle: 'Q1',
      internalChoiceLabel: 'OR',
      supportedQuestionTypes: [
        'MCQ',
        'SHORT_ANSWER',
        'SHORT_ESSAY',
        'LONG_ANSWER',
        'DESCRIPTIVE',
        'NUMERICAL',
        'CASE_STUDY',
        'CODING',
        'MULTI_SELECT',
        'TRUE_FALSE',
        'CUSTOM'
      ],
      customQuestionTypes: ['Algorithm Trace', 'Architecture Diagram'],
      isDefault: true,
      isActive: true,
      createdBy: adminId,
      updatedBy: adminId
    },
    {
      code: 'INT-IA-STD',
      name: 'Internal Assessment (IA / CIE) Template',
      description:
        'Compact institutional Continuous Internal Evaluation template supporting MCQs, Short Answers, Short Essays, Numericals, and Programming questions.',
      institutionName: 'Bangalore Institute of Technology — NSAFEE Autonomous Exam Board',
      departmentName: 'Department of Computer Science & Engineering / MCA',
      headerSubtitle: 'Continuous Internal Evaluation (CIE)',
      defaultAcademicYear: '2025-2026',
      defaultExamTitle: 'Internal Assessment Test',
      defaultInstructions:
        '1. All questions are compulsory unless internal choice (OR) is explicitly specified.\n2. Write concise, syllabus-aligned answers with clear notation.',
      footerText: 'NSAFEE Internal Evaluation • Confidential',
      showPageNumbers: true,
      showBloomTags: true,
      showModuleTags: true,
      numberingStyle: 'NUMERIC',
      internalChoiceLabel: 'OR',
      supportedQuestionTypes: [
        'MCQ',
        'SHORT_ANSWER',
        'SHORT_ESSAY',
        'LONG_ANSWER',
        'DESCRIPTIVE',
        'NUMERICAL',
        'CASE_STUDY',
        'CODING',
        'TRUE_FALSE',
        'CUSTOM'
      ],
      customQuestionTypes: ['Code Debugging'],
      isDefault: false,
      isActive: true,
      createdBy: adminId,
      updatedBy: adminId
    }
  ]);
}

export async function seedDevelopmentData() {
  const existingAdmin = await User.findOne({ email: 'admin@nsafee.edu' });
  if (existingAdmin) {
    await ensureDefaultTemplates(existingAdmin._id);
    return { seeded: false };
  }

  await SystemSettings.findOneAndUpdate(
    { key: 'default' },
    {
      $setOnInsert: {
        key: 'default',
        institutionName: 'NSAFEE University Examination Board',
        tagline: 'Proctor. Assess. Manage.',
        defaultRiskThreshold: 50,
        cameraRequiredDefault: true,
        aiEnabled: true
      }
    },
    { upsert: true, returnDocument: 'after' }
  );

  const cseDept = await Department.create({
    code: 'CSE',
    name: 'Computer Science & Engineering',
    description: 'Algorithms, Systems Architecture, Operating Systems, and Distributed Computing.'
  });

  const dsDept = await Department.create({
    code: 'AI-DS',
    name: 'Artificial Intelligence & Data Science',
    description: 'Machine Learning, Natural Language Processing, and Statistical Inference.'
  });

  const btechCourse = await Course.create({
    code: 'BTECH-CSE',
    name: 'B.Tech Computer Science & Engineering',
    departmentId: cseDept._id,
    durationSemesters: 8
  });

  const mscCourse = await Course.create({
    code: 'MSC-DS',
    name: 'M.Sc Data Science & Applied AI',
    departmentId: dsDept._id,
    durationSemesters: 4
  });

  const cs301 = await Subject.create({
    code: 'CS301',
    name: 'Data Structures & Algorithms',
    courseId: btechCourse._id,
    departmentId: cseDept._id,
    semester: 3,
    credits: 4,
    syllabusSummary: 'Balanced search trees, graph shortest paths, dynamic programming, and amortized analysis.',
    units: [
      { unitNumber: 1, title: 'Balanced Trees & Heaps', topics: ['AVL Trees', 'Red-Black Trees', 'Binary Heaps'] },
      { unitNumber: 2, title: 'Graph Algorithms', topics: ['Dijkstra Shortest Path', 'Minimum Spanning Trees', 'Topological Sort'] },
      { unitNumber: 3, title: 'Dynamic Programming', topics: ['Memoization', 'Tabulation', 'Optimal Substructure'] }
    ]
  });

  const cs304 = await Subject.create({
    code: 'CS304',
    name: 'Operating Systems & Concurrency',
    courseId: btechCourse._id,
    departmentId: cseDept._id,
    semester: 4,
    credits: 4,
    syllabusSummary: 'Process scheduling, synchronization primitives, deadlock prevention, and virtual memory.',
    units: [
      { unitNumber: 1, title: 'CPU Scheduling & Threads', topics: ['Round Robin', 'Multilevel Feedback Queue', 'Mutex & Semaphores'] },
      { unitNumber: 2, title: 'Virtual Memory', topics: ['Paging', 'Page Replacement Policies', 'TLB Caching'] }
    ]
  });

  const ds502 = await Subject.create({
    code: 'DS502',
    name: 'Applied Machine Learning',
    courseId: mscCourse._id,
    departmentId: dsDept._id,
    semester: 2,
    credits: 4,
    syllabusSummary: 'Supervised learning, regularization, gradient boosting, and model evaluation.',
    units: [
      { unitNumber: 1, title: 'Bias-Variance & Regularization', topics: ['Ridge Regression', 'Lasso', 'Cross-Validation'] }
    ]
  });

  const [adminHash, facultyHash, studentHash] = await Promise.all([
    bcrypt.hash('Admin@1234', 10),
    bcrypt.hash('Faculty@1234', 10),
    bcrypt.hash('Student@1234', 10)
  ]);

  const admin = await User.create({
    name: 'Dr. Eleanor Vance',
    email: 'admin@nsafee.edu',
    passwordHash: adminHash,
    role: 'ADMIN',
    departmentId: cseDept._id,
    employeeId: 'ADM-001'
  });

  const faculty1 = await User.create({
    name: 'Prof. Marcus Sterling',
    email: 'faculty@nsafee.edu',
    passwordHash: facultyHash,
    role: 'FACULTY',
    departmentId: cseDept._id,
    employeeId: 'FAC-101'
  });

  const faculty2 = await User.create({
    name: 'Dr. Priya Nair',
    email: 'priya.faculty@nsafee.edu',
    passwordHash: facultyHash,
    role: 'FACULTY',
    departmentId: dsDept._id,
    employeeId: 'FAC-204'
  });

  const student1 = await User.create({
    name: 'Aarav Menon',
    email: 'student@nsafee.edu',
    passwordHash: studentHash,
    role: 'STUDENT',
    departmentId: cseDept._id,
    rollNumber: 'CSE-2026-014'
  });

  const student2 = await User.create({
    name: 'Sofia Lindqvist',
    email: 'sofia.student@nsafee.edu',
    passwordHash: studentHash,
    role: 'STUDENT',
    departmentId: cseDept._id,
    rollNumber: 'CSE-2026-029'
  });

  await FacultyAssignment.insertMany([
    { facultyId: faculty1._id, subjectId: cs301._id, assignedBy: admin._id },
    { facultyId: faculty1._id, subjectId: cs304._id, assignedBy: admin._id },
    { facultyId: faculty2._id, subjectId: ds502._id, assignedBy: admin._id }
  ]);

  await Enrollment.insertMany([
    { studentId: student1._id, subjectId: cs301._id, courseId: btechCourse._id },
    { studentId: student1._id, subjectId: cs304._id, courseId: btechCourse._id },
    { studentId: student2._id, subjectId: cs301._id, courseId: btechCourse._id }
  ]);

  const q1 = await Question.create({
    subjectId: cs301._id,
    unitTitle: 'Balanced Trees & Heaps',
    topic: 'AVL Trees',
    type: 'MCQ',
    prompt: 'What is the worst-case time complexity of searching for a key in a balanced AVL tree containing n nodes?',
    options: [
      { label: 'A', text: 'O(1)' },
      { label: 'B', text: 'O(log n)' },
      { label: 'C', text: 'O(n)' },
      { label: 'D', text: 'O(n log n)' }
    ],
    correctAnswers: ['B'],
    marks: 2,
    difficulty: 'EASY',
    bloomLevel: 'REMEMBER',
    createdBy: faculty1._id,
    approvedBy: faculty1._id
  });

  const q2 = await Question.create({
    subjectId: cs301._id,
    unitTitle: 'Graph Algorithms',
    topic: 'Dijkstra Shortest Path',
    type: 'TRUE_FALSE',
    prompt: 'Dijkstra’s shortest-path algorithm always produces correct shortest paths when graphs include negative-weight edges.',
    options: [
      { label: 'A', text: 'True' },
      { label: 'B', text: 'False' }
    ],
    correctAnswers: ['B'],
    marks: 2,
    difficulty: 'EASY',
    bloomLevel: 'UNDERSTAND',
    createdBy: faculty1._id,
    approvedBy: faculty1._id
  });

  const q3 = await Question.create({
    subjectId: cs301._id,
    unitTitle: 'Graph Algorithms',
    topic: 'Minimum Spanning Trees',
    type: 'MULTI_SELECT',
    prompt: 'Which of the following algorithms can compute a Minimum Spanning Tree for a connected, undirected weighted graph?',
    options: [
      { label: 'A', text: 'Kruskal’s Algorithm' },
      { label: 'B', text: 'Prim’s Algorithm' },
      { label: 'C', text: 'Floyd-Warshall Algorithm' },
      { label: 'D', text: 'Binary Search' }
    ],
    correctAnswers: ['A', 'B'],
    marks: 3,
    difficulty: 'MEDIUM',
    bloomLevel: 'APPLY',
    createdBy: faculty1._id,
    approvedBy: faculty1._id
  });

  const q4 = await Question.create({
    subjectId: cs301._id,
    unitTitle: 'Dynamic Programming',
    topic: 'Memoization vs Tabulation',
    type: 'DESCRIPTIVE',
    prompt: 'Compare top-down memoization and bottom-up tabulation in dynamic programming, including space/stack trade-offs.',
    modelAnswer: 'Top-down memoization uses recursion with caching to compute only reachable subproblems, incurring recursion stack overhead. Bottom-up tabulation fills a table iteratively in topological order, avoiding stack overhead and enabling space optimization.',
    rubric: '2 marks for defining both approaches clearly; 2 marks for recursion stack vs iterative execution trade-off; 1 mark for space optimization or reachability.',
    marks: 5,
    difficulty: 'MEDIUM',
    bloomLevel: 'ANALYZE',
    createdBy: faculty1._id,
    approvedBy: faculty1._id
  });

  const now = new Date();
  const exam = await Examination.create({
    title: 'CS301 Mid-Semester Assessment',
    description: 'Proctored mid-semester assessment covering AVL trees, graph algorithms, and dynamic programming.',
    subjectId: cs301._id,
    createdBy: faculty1._id,
    status: 'IN_PROGRESS',
    startTime: new Date(now.getTime() - 30 * 60 * 1000),
    endTime: new Date(now.getTime() + 6 * 60 * 60 * 1000),
    durationMinutes: 45,
    totalMarks: 12,
    passingMarks: 5,
    instructions: 'Ensure your webcam stays active and remain in fullscreen mode throughout the examination. Do not switch tabs or use clipboard shortcuts.',
    questions: [
      { questionId: q1._id, order: 1 },
      { questionId: q2._id, order: 2 },
      { questionId: q3._id, order: 3 },
      { questionId: q4._id, order: 4 }
    ],
    proctoringConfig: {
      enabled: true,
      requireCamera: true,
      requireFullscreen: true,
      maxTabSwitches: 5,
      riskThreshold: 40,
      policyVersion: 'v3.0',
      materialPreset: 'STRICT_CLOSED_BOOK',
      detectors: {
        faceDetection: true,
        multiplePerson: true,
        headPose: true,
        eyeGaze: true,
        mouthTracking: true,
        blinkDetection: true,
        motionAnalysis: true,
        objectDetection: true,
        poseAndHand: true,
        audioMonitoring: true
      }
    }
  });

  await ExamAssignment.insertMany([
    { examId: exam._id, studentId: student1._id, assignedBy: faculty1._id },
    { examId: exam._id, studentId: student2._id, assignedBy: faculty1._id }
  ]);

  const sampleText = 'An AVL tree is a self-balancing binary search tree where the height difference (balance factor) between left and right subtrees of any node is at most 1. Rotations (LL, RR, LR, RL) restore balance in O(1) pointer updates after insertion or deletion, guaranteeing O(log n) search, insertion, and deletion time complexity. Dijkstra shortest path requires non-negative edge weights because greedy vertex finalization assumes path costs only increase as edges are traversed.';
  const resource = await AcademicResource.create({
    subjectId: cs301._id,
    uploadedBy: faculty1._id,
    title: 'CS301 Unit 1 & 2 Lecture Compendium',
    originalFilename: 'cs301_notes.txt',
    mimeType: 'text/plain',
    sizeBytes: Buffer.byteLength(sampleText, 'utf8'),
    unitTitle: 'Balanced Trees & Graph Algorithms',
    extractedCharCount: sampleText.length,
    chunkCount: 1,
    status: 'READY'
  });

  await ResourceChunk.create({
    resourceId: resource._id,
    subjectId: cs301._id,
    chunkIndex: 0,
    text: sampleText,
    embedding: [],
    tokenCount: sampleText.split(/\s+/).length
  });

  await Notification.create({
    recipientId: student1._id,
    senderId: faculty1._id,
    type: 'EXAM',
    title: 'CS301 Mid-Semester Assessment is Live',
    message: 'Your proctored examination CS301 Mid-Semester Assessment is now active. Complete readiness checks to begin.',
    link: '/student/exams'
  });

  await CodingProblem.insertMany([
    {
      title: 'Two Sum Index Pair',
      slug: 'two-sum-index-pair',
      subjectId: cs301._id,
      unitTitle: 'Unit 2: Hashing & Linear Structures',
      difficulty: 'EASY',
      bloomLevel: 'APPLY',
      tags: ['Arrays', 'Hash Map'],
      description: 'Given a space-separated array of integers on the first line and an integer target on the second line, return the 0-based indices of the two distinct elements that sum to target, formatted as "i j" (with i < j). Assume exactly one valid pair exists.',
      inputFormat: 'Line 1: space-separated integers nums\nLine 2: integer target',
      outputFormat: 'Two space-separated 0-based indices "i j"',
      constraints: ['2 <= nums.length <= 10^4', '-10^9 <= nums[i] <= 10^9', 'Target O(n) time complexity using a hash map'],
      expectedComplexity: 'O(n) time, O(n) auxiliary space',
      editorial: 'Maintain a hash map mapping each visited value to its index. For every nums[i], compute complement = target - nums[i]. If complement already exists in the map, return the pair of indices immediately.',
      starterCode: {
        javascript: `function solve(input) {\n  const [line1, line2] = input.trim().split('\\n');\n  const nums = line1.trim().split(/\\s+/).map(Number);\n  const target = Number(line2.trim());\n  const seen = new Map();\n  for (let i = 0; i < nums.length; i++) {\n    const need = target - nums[i];\n    if (seen.has(need)) return seen.get(need) + ' ' + i;\n    seen.set(nums[i], i);\n  }\n  return '-1 -1';\n}\n`,
        python: `def solve(data: str) -> str:\n    lines = data.strip().splitlines()\n    nums = list(map(int, lines[0].split()))\n    target = int(lines[1])\n    seen = {}\n    for i, val in enumerate(nums):\n        if target - val in seen:\n            return f"{seen[target - val]} {i}"\n        seen[val] = i\n    return "-1 -1"\n`,
        c: `#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\nint main(void) {\n    char line[65536];\n    if (!fgets(line, sizeof(line), stdin)) return 0;\n    long nums[10005]; int n = 0;\n    char *tok = strtok(line, " \\t\\r\\n");\n    while (tok) { nums[n++] = strtol(tok, NULL, 10); tok = strtok(NULL, " \\t\\r\\n"); }\n    long target = 0;\n    scanf("%ld", &target);\n    for (int i = 0; i < n; i++)\n      for (int j = i + 1; j < n; j++)\n        if (nums[i] + nums[j] == target) { printf("%d %d\\n", i, j); return 0; }\n    return 0;\n}\n`,
        cpp: `#include <iostream>\n#include <sstream>\n#include <unordered_map>\n#include <vector>\nusing namespace std;\nint main() {\n    string line;\n    if (!getline(cin, line)) return 0;\n    stringstream ss(line);\n    vector<long long> nums;\n    long long x, target;\n    while (ss >> x) nums.push_back(x);\n    cin >> target;\n    unordered_map<long long, int> seen;\n    for (int i = 0; i < (int)nums.size(); ++i) {\n        long long need = target - nums[i];\n        if (seen.count(need)) { cout << seen[need] << " " << i; return 0; }\n        seen[nums[i]] = i;\n    }\n    return 0;\n}\n`,
        java: ''
      },
      testCases: [
        { input: '2 7 11 15\n9', expectedOutput: '0 1', explanation: 'nums[0] + nums[1] = 2 + 7 = 9', isHidden: false, weight: 1 },
        { input: '3 2 4\n6', expectedOutput: '1 2', explanation: 'nums[1] + nums[2] = 2 + 4 = 6', isHidden: false, weight: 1 },
        { input: '-5 10 4 12 8\n7', expectedOutput: '0 3', explanation: '', isHidden: true, weight: 2 }
      ],
      points: 20,
      status: 'PUBLISHED',
      isPublished: true,
      isDailyChallenge: true,
      createdBy: faculty1._id
    },
    {
      title: 'Valid Bracket Sequence',
      slug: 'valid-bracket-sequence',
      subjectId: cs301._id,
      unitTitle: 'Unit 1: Stacks & Linear ADTs',
      difficulty: 'EASY',
      bloomLevel: 'APPLY',
      tags: ['Stack', 'Strings'],
      description: 'Given a string containing only bracket characters (), {}, and [], determine if every opening bracket is closed by the same type of bracket in the correct LIFO order. Return "true" if valid, otherwise "false".',
      inputFormat: 'Single line string s containing bracket characters',
      outputFormat: '"true" or "false"',
      constraints: ['1 <= s.length <= 10^4', 'O(n) time and O(n) auxiliary stack space'],
      expectedComplexity: 'O(n) time, O(n) stack space',
      editorial: 'Push opening brackets onto a stack. When encountering a closing bracket, pop the stack and verify it matches the expected opening partner. The sequence is valid iff every match succeeds and the stack is empty at the end.',
      starterCode: {
        javascript: `function solve(input) {\n  const s = input.trim();\n  const stack = [];\n  const pairs = { ')': '(', ']': '[', '}': '{' };\n  for (const ch of s) {\n    if (pairs[ch]) {\n      if (stack.pop() !== pairs[ch]) return 'false';\n    } else {\n      stack.push(ch);\n    }\n  }\n  return stack.length === 0 ? 'true' : 'false';\n}\n`,
        python: `def solve(data: str) -> str:\n    s = data.strip()\n    stack = []\n    pairs = {')': '(', ']': '[', '}': '{'}\n    for ch in s:\n        if ch in pairs:\n            if not stack or stack.pop() != pairs[ch]:\n                return 'false'\n        else:\n            stack.append(ch)\n    return 'true' if not stack else 'false'\n`,
        c: `#include <stdio.h>\n#include <string.h>\nint main(void) {\n    char s[10005], st[10005]; int top = 0;\n    if (scanf("%10000s", s) != 1) return 0;\n    for (int i = 0; s[i]; i++) {\n        char c = s[i];\n        if (c=='(' || c=='[' || c=='{') st[top++] = c;\n        else {\n            if (top == 0) { printf("false"); return 0; }\n            char p = st[--top];\n            if ((c==')'&&p!='(')||(c==']'&&p!='[')||(c=='}'&&p!='{')) { printf("false"); return 0; }\n        }\n    }\n    printf("%s", top == 0 ? "true" : "false");\n    return 0;\n}\n`,
        cpp: `#include <iostream>\n#include <stack>\nusing namespace std;\nint main() {\n    string s; cin >> s;\n    stack<char> st;\n    for (char c : s) {\n        if (c=='('||c=='['||c=='{') st.push(c);\n        else {\n            if (st.empty()) { cout << "false"; return 0; }\n            char p = st.top(); st.pop();\n            if ((c==')'&&p!='(')||(c==']'&&p!='[')||(c=='}'&&p!='{')) { cout << "false"; return 0; }\n        }\n    }\n    cout << (st.empty() ? "true" : "false");\n    return 0;\n}\n`,
        java: ''
      },
      testCases: [
        { input: '({[]})', expectedOutput: 'true', explanation: 'Nested brackets match cleanly.', isHidden: false, weight: 1 },
        { input: '([)]', expectedOutput: 'false', explanation: 'Closing order mismatches opening stack.', isHidden: false, weight: 1 },
        { input: '((({{{[[[]]]}}})))', expectedOutput: 'true', explanation: '', isHidden: true, weight: 2 }
      ],
      points: 25,
      status: 'PUBLISHED',
      isPublished: true,
      createdBy: faculty1._id
    },
    {
      title: 'Maximum Contiguous Subarray Sum',
      slug: 'maximum-contiguous-subarray-sum',
      subjectId: cs301._id,
      unitTitle: 'Unit 3: Dynamic Programming',
      difficulty: 'MEDIUM',
      bloomLevel: 'ANALYZE',
      tags: ['Dynamic Programming', 'Kadane'],
      description: 'Given a space-separated sequence of integers (which may include negative values), find the contiguous non-empty subarray with the largest sum and return that maximum sum.',
      inputFormat: 'Single line of space-separated integers',
      outputFormat: 'Single integer representing the maximum subarray sum',
      constraints: ['1 <= n <= 10^5', 'Solve in O(n) time and O(1) space using Kadane’s algorithm'],
      expectedComplexity: 'O(n) time, O(1) space',
      editorial: 'Use Kadane’s algorithm: track cur = max(nums[i], cur + nums[i]) and best = max(best, cur) in a single linear pass.',
      starterCode: {
        javascript: `function solve(input) {\n  const nums = input.trim().split(/\\s+/).map(Number);\n  let best = nums[0];\n  let cur = nums[0];\n  for (let i = 1; i < nums.length; i++) {\n    cur = Math.max(nums[i], cur + nums[i]);\n    best = Math.max(best, cur);\n  }\n  return String(best);\n}\n`,
        python: `def solve(data: str) -> str:\n    nums = list(map(int, data.strip().split()))\n    best = cur = nums[0]\n    for x in nums[1:]:\n        cur = max(x, cur + x)\n        best = max(best, cur)\n    return str(best)\n`,
        c: `#include <stdio.h>\nint main(void) {\n    long long x, best, cur; int first = 1;\n    while (scanf("%lld", &x) == 1) {\n        if (first) { best = cur = x; first = 0; }\n        else { cur = (cur + x > x) ? cur + x : x; if (cur > best) best = cur; }\n    }\n    if (!first) printf("%lld", best);\n    return 0;\n}\n`,
        cpp: `#include <iostream>\n#include <algorithm>\nusing namespace std;\nint main() {\n    long long x, best = 0, cur = 0; bool first = true;\n    while (cin >> x) {\n        if (first) { best = cur = x; first = false; }\n        else { cur = max(x, cur + x); best = max(best, cur); }\n    }\n    if (!first) cout << best;\n    return 0;\n}\n`,
        java: ''
      },
      testCases: [
        { input: '-2 1 -3 4 -1 2 1 -5 4', expectedOutput: '6', explanation: 'Subarray [4, -1, 2, 1] sums to 6.', isHidden: false, weight: 1 },
        { input: '-8 -3 -6 -2 -5', expectedOutput: '-2', explanation: 'Single largest negative element.', isHidden: false, weight: 1 },
        { input: '5 4 -1 7 8', expectedOutput: '23', explanation: '', isHidden: true, weight: 2 }
      ],
      points: 35,
      status: 'PUBLISHED',
      isPublished: true,
      createdBy: faculty1._id
    }
  ]);

  await ensureDefaultTemplates(admin._id);

  return { seeded: true, admin, faculty1, faculty2, student1, student2, cs301, cs304, ds502, exam };
}
