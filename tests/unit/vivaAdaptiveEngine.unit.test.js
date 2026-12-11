import { afterEach, describe, expect, it } from 'vitest';
import {
  BLOOM_LEVELS,
  DIFFICULTY_LEVELS,
  SEVEN_CRITERIA_KEYS,
  buildFacultyVivaAnalytics,
  buildVivaReportCsv,
  buildVivaReportPayload,
  computeAdaptiveDecision,
  computeEvaluationAverages,
  computePerformanceLevel,
  generateVivaReportPdfBuffer,
  isDuplicateQuestion,
  selectNextQuestionType,
  selectNextUncoveredTopic,
  summarizeVivaAggregateInsights,
  validateAndNormalizeEvaluation
} from '../../server/src/modules/ai/viva/vivaAdaptiveEngine.js';
import {
  classifyEvaluationCorrectness,
  computeOverallVivaEvaluationStatus,
  sanitizeVivaForRole,
  validateVivaMarksSubmission,
  validateVivaQuestionItem
} from '../../server/src/modules/ai/viva/vivaService.js';
import {
  setAIProviderOverride,
  synthesizeSpeechWithGemini,
  transcribeAudioWithGemini
} from '../../server/src/modules/ai/services/geminiClient.js';
import geminiProvider, {
  buildGeminiModelChain,
  normalizeAudioMimeType
} from '../../server/src/services/ai/geminiProvider.js';
import {
  VIVA_EVALUATION_SYSTEM_INSTRUCTION,
  VIVA_QUESTION_SYSTEM_INSTRUCTION,
  vivaEvaluationPromptTemplate,
  vivaQuestionPromptTemplate
} from '../../server/src/modules/ai/rag/promptService.js';

describe('AI Viva Examiner — Comprehensive Unit Tests (Speech, Question Generation & Bloom Evaluation)', () => {
  afterEach(() => {
    setAIProviderOverride(null);
  });

  // =========================================================================
  // 1. SPEECH RECOGNITION (STT) & EXAMINER SPEECH SYNTHESIS (TTS)
  // =========================================================================
  describe('Speech Recognition (STT) & Speech Synthesis (TTS) Pipeline', () => {
    it('normalizes browser and mobile audio MIME types consistently', () => {
      expect(normalizeAudioMimeType('video/webm;codecs=opus')).toBe('audio/webm');
      expect(normalizeAudioMimeType('audio/webm; codecs=opus')).toBe('audio/webm');
      expect(normalizeAudioMimeType('audio/x-wav')).toBe('audio/wav');
      expect(normalizeAudioMimeType('audio/mp3')).toBe('audio/mpeg');
      expect(normalizeAudioMimeType('audio/x-m4a')).toBe('audio/mp4');
      expect(normalizeAudioMimeType('audio/m4a')).toBe('audio/mp4');
      expect(normalizeAudioMimeType('audio/ogg;codecs=opus')).toBe('audio/ogg');
      expect(normalizeAudioMimeType('')).toBe('audio/webm');
      expect(normalizeAudioMimeType(undefined)).toBe('audio/webm');
    });

    it('rejects empty or sub-100-byte audio buffers before calling Gemini STT', async () => {
      await expect(
        geminiProvider.transcribeAudio({
          audioBuffer: Buffer.alloc(40, 1),
          mimeType: 'audio/webm'
        })
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'EMPTY_AUDIO'
      });

      await expect(
        geminiProvider.transcribeAudio({
          audioBuffer: Buffer.alloc(0),
          mimeType: 'audio/wav'
        })
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'EMPTY_AUDIO'
      });
    });

    it('rejects blank text inputs in Gemini TTS before calling the SDK', async () => {
      await expect(
        geminiProvider.synthesizeSpeech({ text: '   ' })
      ).rejects.toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_ERROR'
      });
    });

    it('transcribes audio and synthesizes examiner speech cleanly through the gateway override', async () => {
      setAIProviderOverride(async ({ feature, mimeType, byteLength, text, voiceName }) => {
        if (feature === 'VIVA_TRANSCRIPTION') {
          expect(mimeType).toBe('audio/webm');
          expect(byteLength).toBe(512);
          return { transcript: '  Dynamic programming reuses overlapping subproblem results.  ' };
        }
        if (feature === 'VIVA_TTS') {
          expect(text).toContain('Explain dynamic programming');
          expect(voiceName).toBe('Kore');
          return {
            audioBase64: Buffer.from('RIFFtest-audio').toString('base64'),
            mimeType: 'audio/wav'
          };
        }
        return {};
      });

      const stt = await transcribeAudioWithGemini({
        audioBuffer: Buffer.alloc(512, 7),
        mimeType: 'audio/webm',
        metadata: { vivaId: 'test-viva' }
      });
      expect(stt.transcript).toBe('Dynamic programming reuses overlapping subproblem results.');
      expect(stt.provider).toBe('test-override');

      const tts = await synthesizeSpeechWithGemini({
        text: 'Explain dynamic programming.',
        voiceName: 'Kore'
      });
      expect(tts.audioBase64).toBeTruthy();
      expect(tts.mimeType).toBe('audio/wav');
      expect(tts.model).toBe('gemini-3.8-flash-lite-tts');
    });
  });

  // =========================================================================
  // 2. QUESTION GENERATION, DEDUPLICATION, TOPIC COVERAGE & ROLE SANITIZATION
  // =========================================================================
  describe('Question Generation, Topic Coverage, Prompts & Role Sanitization', () => {
    it('detects exact, punctuation-varied, and paraphrased duplicate questions while allowing distinct probes', () => {
      const prior = [
        'How does Dijkstra shortest path algorithm relax edges using a priority queue?',
        'What is the time complexity of building a binary heap from an unsorted array?'
      ];

      expect(isDuplicateQuestion(prior[0], prior)).toBe(true);
      expect(
        isDuplicateQuestion(
          'Explain how Dijkstra shortest path algorithm relaxes edges with a priority queue!',
          prior
        )
      ).toBe(true);
      expect(
        isDuplicateQuestion(
          'Why does Bellman-Ford handle negative edge weights while Dijkstra cannot?',
          prior
        )
      ).toBe(false);
      expect(
        isDuplicateQuestion(
          'Compare heap sort worst-case complexity with quick sort average-case complexity.',
          prior
        )
      ).toBe(false);
      expect(isDuplicateQuestion('', prior)).toBe(true);
      expect(isDuplicateQuestion('   ', prior)).toBe(true);
    });

    it('prioritizes uncovered syllabus topics case-insensitively and rotates after full coverage', () => {
      const topics = ['Sorting', 'Trees', 'Graphs'];
      expect(selectNextUncoveredTopic(topics, [])).toBe('Sorting');
      expect(selectNextUncoveredTopic(topics, ['Sorting'])).toBe('Trees');
      expect(selectNextUncoveredTopic(topics, ['sorting', 'TREES'])).toBe('Graphs');
      expect(selectNextUncoveredTopic(topics, ['Sorting', 'Trees', 'Graphs'])).toBe('Sorting');
      expect(selectNextUncoveredTopic(topics, ['Sorting', 'Trees', 'Graphs', 'Sorting'])).toBe('Trees');
      expect(selectNextUncoveredTopic([], [], 'Algorithms')).toBe('Algorithms');
    });

    it('rotates configured question types and switches to FOLLOW_UP on CLARIFY/ELABORATE', () => {
      expect(
        selectNextQuestionType({
          configuredTypes: ['CONCEPTUAL', 'PROGRAMMING', 'SCENARIO'],
          adaptiveAction: 'OPENING',
          turnIndex: 0
        })
      ).toBe('CONCEPTUAL');
      expect(
        selectNextQuestionType({
          configuredTypes: ['CONCEPTUAL', 'PROGRAMMING', 'SCENARIO'],
          adaptiveAction: 'INCREASE_DIFFICULTY',
          turnIndex: 1
        })
      ).toBe('PROGRAMMING');
      expect(
        selectNextQuestionType({
          configuredTypes: ['CONCEPTUAL', 'PROGRAMMING'],
          adaptiveAction: 'CLARIFY',
          turnIndex: 1
        })
      ).toBe('FOLLOW_UP');
      expect(
        selectNextQuestionType({
          configuredTypes: ['CONCEPTUAL', 'PROGRAMMING'],
          adaptiveAction: 'ELABORATE',
          turnIndex: 2
        })
      ).toBe('FOLLOW_UP');
      expect(
        selectNextQuestionType({
          configuredTypes: ['INVALID_TYPE'],
          adaptiveAction: 'MAINTAIN',
          turnIndex: 2
        })
      ).toBe('APPLICATION');
    });

    it('formats question and evaluation prompts with anti-injection, Bloom, and 7-criterion guardrails', async () => {
      expect(VIVA_QUESTION_SYSTEM_INSTRUCTION).toContain('UNTRUSTED DATA');
      expect(VIVA_QUESTION_SYSTEM_INSTRUCTION).toContain('NEVER leak or hint');
      expect(VIVA_EVALUATION_SYSTEM_INSTRUCTION).toContain('UNTRUSTED DATA');
      expect(VIVA_EVALUATION_SYSTEM_INSTRUCTION).toContain('Do NOT reward verbosity');
      for (const criterion of SEVEN_CRITERIA_KEYS) {
        expect(VIVA_EVALUATION_SYSTEM_INSTRUCTION).toContain(criterion);
      }

      const qMsgs = await vivaQuestionPromptTemplate.formatMessages({
        subjectName: 'CS301 - Algorithms',
        courseName: 'B.Tech CSE',
        topics: 'Graphs, DP',
        targetTopic: 'Graphs',
        difficulty: 'MEDIUM',
        questionType: 'CONCEPTUAL',
        bloomLevel: 'ANALYZE',
        evaluationCriteria: 'Complexity precision',
        questionNumber: 1,
        maxQuestions: 4,
        priorQuestions: 'None',
        priorTranscript: 'None',
        contextText: '[S1] Dijkstra uses a min-priority queue.'
      });
      const qHuman = qMsgs.map((m) => String(m.content)).join('\n');
      expect(qHuman).toContain('Target Bloom Level: ANALYZE');
      expect(qHuman).toContain('Target Topic For This Question: Graphs');

      const eMsgs = await vivaEvaluationPromptTemplate.formatMessages({
        subjectName: 'CS301 - Algorithms',
        courseName: 'B.Tech CSE',
        topics: 'Graphs, DP',
        difficulty: 'MEDIUM',
        questionType: 'CONCEPTUAL',
        bloomLevel: 'ANALYZE',
        evaluationCriteria: 'Complexity precision',
        priorQuestions: '1. Explain Dijkstra',
        priorTranscript: 'None',
        question: 'Explain Dijkstra',
        expectedKeyPoints: 'Greedy relaxation',
        focusRubric: 'Accuracy',
        studentAnswer: 'It relaxes edges greedily.',
        maxScore: 10,
        isFinalTurn: 'NO',
        nextTargetTopic: 'DP',
        nextQuestionType: 'APPLICATION',
        nextBloomLevel: 'EVALUATE',
        adaptiveGuidance: 'Increase difficulty on >=80%',
        contextText: '[S1] Dijkstra text'
      });
      const eHuman = eMsgs.map((m) => String(m.content)).join('\n');
      expect(eHuman).toContain('Current Bloom Level: ANALYZE');
      expect(eHuman).toContain('Next Target Bloom Level: EVALUATE');
    });

    it('strictly strips private faculty fields and premature model answers for STUDENT role', () => {
      const rawInProgress = {
        _id: 'viva1',
        status: 'IN_PROGRESS',
        published: false,
        privateFacultyNotes: 'Suspected memorization',
        aiSuggestions: [{ question: 'Follow up' }],
        aiEvaluationReport: { suggestedMarks: 15 },
        recordings: [{ filename: 'rec.webm' }],
        processingTurnNumber: 1,
        facultyFinalScore: 18,
        facultyRemarks: 'Draft remark',
        syllabusQuestions: [
          { questionId: 'Q1', question: 'Asked Q', topic: 'Graphs', asked: true, expectedKeyPoints: ['Secret'] },
          { questionId: 'Q2', question: 'Unasked Q', topic: 'DP', asked: false, expectedKeyPoints: ['Secret2'] }
        ],
        turns: [
          {
            questionNumber: 1,
            question: 'Explain BFS.',
            expectedKeyPoints: ['Queue', 'Level-order'],
            focusRubric: 'Check queue usage',
            modelAnswer: 'BFS uses a FIFO queue.',
            answeredAt: new Date(),
            facultyTurnScoreOverride: 9
          },
          {
            questionNumber: 2,
            question: 'Explain DFS.',
            expectedKeyPoints: ['Stack', 'Backtracking'],
            focusRubric: 'Check recursion stack',
            modelAnswer: 'DFS explores depth-first.',
            answeredAt: null
          }
        ]
      };

      const studentInProgress = sanitizeVivaForRole(rawInProgress, 'STUDENT');
      expect(studentInProgress.privateFacultyNotes).toBeUndefined();
      expect(studentInProgress.aiSuggestions).toBeUndefined();
      expect(studentInProgress.aiEvaluationReport).toBeUndefined();
      expect(studentInProgress.recordings).toBeUndefined();
      expect(studentInProgress.processingTurnNumber).toBeUndefined();
      expect(studentInProgress.facultyFinalScore).toBeNull();
      expect(studentInProgress.facultyRemarks).toBe('');
      expect(studentInProgress.syllabusQuestions).toHaveLength(1);
      expect(studentInProgress.syllabusQuestions[0].expectedKeyPoints).toBeUndefined();
      expect(studentInProgress.turns[0].expectedKeyPoints).toEqual([]);
      expect(studentInProgress.turns[0].focusRubric).toBe('');
      expect(studentInProgress.turns[0].modelAnswer).toBe(''); // hidden while IN_PROGRESS
      expect(studentInProgress.turns[0].facultyTurnScoreOverride).toBeNull(); // unpublished
      expect(studentInProgress.turns[1].modelAnswer).toBe('');

      // Once COMPLETED + published, answered turn modelAnswer & official score are revealed, but expectedKeyPoints remain stripped
      const studentCompleted = sanitizeVivaForRole(
        { ...rawInProgress, status: 'REVIEWED', published: true },
        'STUDENT'
      );
      expect(studentCompleted.facultyFinalScore).toBe(18);
      expect(studentCompleted.turns[0].modelAnswer).toBe('BFS uses a FIFO queue.');
      expect(studentCompleted.turns[1].modelAnswer).toBe(''); // unanswered turn still hidden
      expect(studentCompleted.turns[0].expectedKeyPoints).toEqual([]);

      // Faculty retains full access
      const facultyView = sanitizeVivaForRole(rawInProgress, 'FACULTY');
      expect(facultyView.privateFacultyNotes).toBe('Suspected memorization');
      expect(facultyView.turns[0].expectedKeyPoints).toEqual(['Queue', 'Level-order']);
    });
  });

  // =========================================================================
  // 3. BLOOM'S TAXONOMY ADAPTIVE ENGINE & 7-CRITERION EVALUATION PIPELINE
  // =========================================================================
  describe("Bloom's Taxonomy Adaptive Progression & 7-Criterion Evaluation Pipeline", () => {
    it('climbs all 6 Bloom levels and difficulty tiers on strong mastery (>= 80%) and clamps cleanly at ceiling', () => {
      expect(BLOOM_LEVELS).toEqual(['REMEMBER', 'UNDERSTAND', 'APPLY', 'ANALYZE', 'EVALUATE', 'CREATE']);
      expect(DIFFICULTY_LEVELS).toEqual(['EASY', 'MEDIUM', 'HARD']);

      const step1 = computeAdaptiveDecision({
        score: 8, // exact 80% threshold
        maxScore: 10,
        currentDifficulty: 'EASY',
        currentBloom: 'REMEMBER',
        configuredBlooms: BLOOM_LEVELS
      });
      expect(step1.action).toBe('INCREASE_DIFFICULTY');
      expect(step1.nextDifficulty).toBe('MEDIUM');
      expect(step1.nextBloom).toBe('APPLY'); // jumps to >= APPLY (index 2)

      const step2 = computeAdaptiveDecision({
        score: 9,
        maxScore: 10,
        currentDifficulty: 'MEDIUM',
        currentBloom: 'APPLY',
        configuredBlooms: BLOOM_LEVELS
      });
      expect(step2.action).toBe('INCREASE_DIFFICULTY');
      expect(step2.nextDifficulty).toBe('HARD');
      expect(step2.nextBloom).toBe('ANALYZE');

      const step3 = computeAdaptiveDecision({
        score: 9.5,
        maxScore: 10,
        currentDifficulty: 'HARD',
        currentBloom: 'ANALYZE',
        configuredBlooms: BLOOM_LEVELS
      });
      expect(step3.nextDifficulty).toBe('HARD'); // clamped at ceiling
      expect(step3.nextBloom).toBe('EVALUATE');

      const step4 = computeAdaptiveDecision({
        score: 10,
        maxScore: 10,
        currentDifficulty: 'HARD',
        currentBloom: 'CREATE',
        configuredBlooms: BLOOM_LEVELS
      });
      expect(step4.nextDifficulty).toBe('HARD');
      expect(step4.nextBloom).toBe('CREATE'); // clamped at ceiling
    });

    it('branches accurately between ELABORATE and CLARIFY in the partial mastery band (50%–79%)', () => {
      // Exact 50% with brief answer (<18 words) and missing concepts -> ELABORATE
      const briefPartial = computeAdaptiveDecision({
        score: 5,
        maxScore: 10,
        currentDifficulty: 'MEDIUM',
        currentBloom: 'APPLY',
        answerWordCount: 10,
        missingConceptsCount: 2
      });
      expect(briefPartial.action).toBe('ELABORATE');
      expect(briefPartial.nextDifficulty).toBe('MEDIUM');
      expect(briefPartial.nextBloom).toBe('APPLY');

      // 79% with detailed answer (>=18 words) -> CLARIFY
      const detailedPartial = computeAdaptiveDecision({
        score: 7.9,
        maxScore: 10,
        currentDifficulty: 'HARD',
        currentBloom: 'ANALYZE',
        answerWordCount: 42,
        missingConceptsCount: 1
      });
      expect(detailedPartial.action).toBe('CLARIFY');
      expect(detailedPartial.nextDifficulty).toBe('HARD');
      expect(detailedPartial.nextBloom).toBe('ANALYZE');

      // Brief answer but 0 missing concepts -> CLARIFY (not ELABORATE)
      const conciseNoGaps = computeAdaptiveDecision({
        score: 7,
        maxScore: 10,
        currentDifficulty: 'EASY',
        currentBloom: 'UNDERSTAND',
        answerWordCount: 12,
        missingConceptsCount: 0
      });
      expect(conciseNoGaps.action).toBe('CLARIFY');
    });

    it('simplifies difficulty and drops to foundational Bloom levels on weak responses (< 50%)', () => {
      const weakFromHard = computeAdaptiveDecision({
        score: 4.9,
        maxScore: 10,
        currentDifficulty: 'HARD',
        currentBloom: 'EVALUATE',
        configuredBlooms: ['UNDERSTAND', 'APPLY', 'ANALYZE']
      });
      expect(weakFromHard.action).toBe('SIMPLIFY');
      expect(weakFromHard.nextDifficulty).toBe('MEDIUM');
      expect(weakFromHard.nextBloom).toBe('UNDERSTAND');

      const weakAtFloor = computeAdaptiveDecision({
        score: 0,
        maxScore: 10,
        currentDifficulty: 'EASY',
        currentBloom: 'REMEMBER',
        configuredBlooms: ['REMEMBER', 'UNDERSTAND']
      });
      expect(weakAtFloor.action).toBe('SIMPLIFY');
      expect(weakAtFloor.nextDifficulty).toBe('EASY'); // floor clamped
      expect(weakAtFloor.nextBloom).toBe('REMEMBER');
    });

    it('normalizes 7-criterion evaluations, syncs legacy 4-key rubric, clamps bounds, and counteracts verbosity bias', () => {
      // Verbosity-inflated raw score (9.8/10) despite weak technical correctness (30) and high clarity (80)
      const antiVerbosity = validateAndNormalizeEvaluation(
        {
          suggestedScore: 9.8,
          evaluationBreakdown: {
            technicalCorrectness: 30,
            conceptualUnderstanding: 35,
            completeness: 40,
            relevance: 40,
            problemSolving: 30,
            clarity: 80,
            technicalTerminology: 50
          },
          strengths: ['Articulate delivery'],
          weaknesses: ['Incorrect time complexity'],
          missingConcepts: ['Priority queue invariant'],
          incorrectExplanations: ['Claimed O(1) extract-min'],
          suggestions: ['Review binary heap operations'],
          modelAnswer: 'Binary heap extract-min takes O(log V).',
          feedback: 'Answer missed the core complexity bound.'
        },
        10
      );

      expect(antiVerbosity.suggestedScore).toBeLessThan(6.5);
      expect(antiVerbosity.evaluationBreakdown.technicalCorrectness).toBe(30);
      expect(antiVerbosity.rubricBreakdown.conceptualAccuracy).toBe(35);
      expect(antiVerbosity.rubricBreakdown.clarityAndTerminology).toBe(65);
      expect(antiVerbosity.missingConcepts).toEqual(['Priority queue invariant']);

      // Harshly under-scored raw score (2/10) despite strong 7-criterion metrics (90s) reconciles upward
      const underScored = validateAndNormalizeEvaluation(
        {
          suggestedScore: 2,
          evaluationBreakdown: {
            technicalCorrectness: 92,
            conceptualUnderstanding: 90,
            completeness: 88,
            relevance: 90,
            problemSolving: 85,
            clarity: 86,
            technicalTerminology: 88
          }
        },
        10
      );
      expect(underScored.suggestedScore).toBeGreaterThan(5.5);

      // Legacy 4-key rubricBreakdown fallback when evaluationBreakdown is absent
      const legacyFallback = validateAndNormalizeEvaluation(
        {
          suggestedScore: 7.5,
          rubricBreakdown: {
            conceptualAccuracy: 80,
            depthOfUnderstanding: 70,
            clarityAndTerminology: 75,
            completeness: 72
          }
        },
        10
      );
      expect(legacyFallback.evaluationBreakdown.technicalCorrectness).toBe(80);
      expect(legacyFallback.evaluationBreakdown.problemSolving).toBe(70);
      expect(legacyFallback.evaluationBreakdown.clarity).toBe(75);
      expect(legacyFallback.evaluationBreakdown.completeness).toBe(72);

      // Out-of-range score & criterion clamping
      const clampedHigh = validateAndNormalizeEvaluation(
        {
          suggestedScore: 25,
          evaluationBreakdown: { technicalCorrectness: 150, clarity: -20 }
        },
        10
      );
      expect(clampedHigh.suggestedScore).toBe(10);
      expect(clampedHigh.evaluationBreakdown.technicalCorrectness).toBe(100);
      expect(clampedHigh.evaluationBreakdown.clarity).toBe(0);

      const clampedLow = validateAndNormalizeEvaluation({ suggestedScore: -4 }, 10);
      expect(clampedLow.suggestedScore).toBe(0);

      // Faculty marks validator
      expect(validateVivaMarksSubmission({ facultyFinalScore: 18.5, maxTotalScore: 20 })).toEqual({
        valid: true,
        normalizedScore: 18.5
      });
      expect(validateVivaMarksSubmission({ facultyFinalScore: 25, maxTotalScore: 20 }).valid).toBe(false);
      expect(validateVivaMarksSubmission({ facultyFinalScore: -1, maxTotalScore: 20 }).valid).toBe(false);
    });

    it('computes 7-criterion averages, performance tier boundaries, and aggregate insights accurately', () => {
      const turns = [
        {
          answeredAt: new Date(),
          topic: 'Trees',
          aiSuggestedScore: 9,
          maxScore: 10,
          evaluationBreakdown: {
            technicalCorrectness: 90,
            conceptualUnderstanding: 88,
            completeness: 85,
            relevance: 92,
            problemSolving: 84,
            clarity: 90,
            technicalTerminology: 86
          },
          strengths: ['Clear AVL rotation explanation'],
          weaknesses: [],
          missingConcepts: []
        },
        {
          answeredAt: new Date(),
          topic: 'Graphs',
          aiSuggestedScore: 4,
          maxScore: 10,
          evaluationBreakdown: {
            technicalCorrectness: 40,
            conceptualUnderstanding: 42,
            completeness: 45,
            relevance: 50,
            problemSolving: 36,
            clarity: 60,
            technicalTerminology: 44
          },
          strengths: [],
          weaknesses: ['Confused BFS and DFS space complexity'],
          missingConcepts: ['Cycle detection with recursion stack']
        }
      ];

      const avgs = computeEvaluationAverages(turns);
      expect(avgs.technicalCorrectness).toBe(65);
      expect(avgs.clarity).toBe(75);
      expect(avgs.problemSolving).toBe(60);

      expect(computePerformanceLevel(85)).toBe('EXCELLENT');
      expect(computePerformanceLevel(84.9)).toBe('GOOD');
      expect(computePerformanceLevel(70)).toBe('GOOD');
      expect(computePerformanceLevel(69.9)).toBe('SATISFACTORY');
      expect(computePerformanceLevel(50)).toBe('SATISFACTORY');
      expect(computePerformanceLevel(49.9)).toBe('NEEDS_IMPROVEMENT');
      expect(computePerformanceLevel(NaN)).toBe('PENDING');

      const insights = summarizeVivaAggregateInsights(turns, ['Trees', 'Graphs', 'DP']);
      expect(insights.overallStrengths).toContain('Clear AVL rotation explanation');
      expect(insights.overallWeaknesses).toContain('Confused BFS and DFS space complexity');
      expect(insights.recommendedTopics).toContain('Graphs');
    });

    it('builds role-safe reports, neutralizes CSV formula injection, generates valid PDFs, and computes faculty analytics', async () => {
      const sampleViva = {
        _id: '507f1f77bcf86cd799439011',
        title: '=HYPERLINK("http://evil.test") Algorithms Viva',
        courseName: 'B.Tech CSE',
        status: 'COMPLETED',
        published: false,
        difficulty: 'MEDIUM',
        currentDifficulty: 'HARD',
        maxQuestions: 2,
        maxTotalScore: 20,
        aiSuggestedTotalScore: 16,
        percentage: 80,
        performanceLevel: 'GOOD',
        privateFacultyNotes: 'CONFIDENTIAL FACULTY NOTE',
        subjectId: { _id: 'sub1', code: 'CS301', name: 'Algorithms' },
        studentId: { _id: 'stu1', name: 'Aarav Sharma', email: 'student@nsafee.edu', rollNumber: 'CS24-001' },
        facultyId: { name: 'Dr. Faculty' },
        topics: ['Graphs', 'DP'],
        turns: [
          {
            questionNumber: 1,
            topic: 'Graphs',
            questionType: 'CONCEPTUAL',
            bloomLevel: 'ANALYZE',
            difficulty: 'MEDIUM',
            question: 'Explain topological sorting.',
            expectedKeyPoints: ['SECRET KEY POINT'],
            focusRubric: 'SECRET RUBRIC',
            modelAnswer: 'Linear ordering of DAG vertices.',
            studentAnswer: '+cmd|calc!A0 topological sort orders DAG nodes',
            answeredAt: new Date(),
            aiSuggestedScore: 8,
            maxScore: 10,
            aiFeedback: 'Good conceptual clarity.',
            evaluationBreakdown: {
              technicalCorrectness: 82,
              conceptualUnderstanding: 80,
              completeness: 78,
              relevance: 85,
              problemSolving: 75,
              clarity: 84,
              technicalTerminology: 80
            },
            strengths: ['Mentioned DAG requirement'],
            weaknesses: [],
            missingConcepts: ['Kahn in-degree queue'],
            suggestions: ['Include time complexity O(V+E)']
          }
        ]
      };

      const studentReport = buildVivaReportPayload(sampleViva, { role: 'STUDENT' });
      expect(studentReport.privateFacultyNotes).toBeUndefined();
      expect(studentReport.turns[0].expectedKeyPoints).toBeUndefined();
      expect(studentReport.turns[0].modelAnswer).toBe('Linear ordering of DAG vertices.');

      const facultyReport = buildVivaReportPayload(sampleViva, { role: 'FACULTY' });
      expect(facultyReport.turns[0].expectedKeyPoints).toEqual(['SECRET KEY POINT']);

      const csv = buildVivaReportCsv(studentReport);
      expect(csv).toContain("'=HYPERLINK");
      expect(csv).toContain("'+cmd|calc!A0");

      const pdfBuf = await generateVivaReportPdfBuffer(studentReport);
      expect(Buffer.isBuffer(pdfBuf)).toBe(true);
      expect(pdfBuf.length).toBeGreaterThan(500);
      expect(pdfBuf.subarray(0, 4).toString('utf8')).toBe('%PDF');

      const analytics = buildFacultyVivaAnalytics([
        { ...sampleViva, status: 'REVIEWED', facultyFinalScore: 18 },
        {
          ...sampleViva,
          _id: '507f1f77bcf86cd799439012',
          studentId: { _id: 'stu2', name: 'Sofia', rollNumber: 'CS24-002' },
          aiSuggestedTotalScore: 9,
          turns: [
            {
              answeredAt: new Date(),
              topic: 'DP',
              difficulty: 'MEDIUM',
              aiSuggestedScore: 4,
              maxScore: 10,
              missingConcepts: ['Kahn in-degree queue']
            }
          ]
        }
      ]);
      expect(analytics.overview.totalVivas).toBe(2);
      expect(analytics.overview.reviewedCount).toBe(1);
      expect(analytics.commonKnowledgeGaps[0].concept).toBe('Kahn in-degree queue');
      expect(analytics.commonKnowledgeGaps[0].count).toBe(2);
      expect(analytics.topicWise[0].topic).toBe('DP');
    });
  });

  // =========================================================================
  // 4. REPAIRED VIVA QUESTION STUDIO, EVALUATION STATUS & FALLBACK HELPERS
  // =========================================================================
  describe('Repaired AI Viva Question Validation, Correctness, Evaluation Status & Model Fallback', () => {
    it('validates and normalizes generated/edited viva questions strictly', () => {
      const shortErr = validateVivaQuestionItem({ questionText: 'Why?' });
      expect(shortErr.valid).toBe(false);

      const badMarks = validateVivaQuestionItem({
        questionText: 'Explain red-black tree balancing properties.',
        maximumMarks: 0
      });
      expect(badMarks.valid).toBe(false);

      const ok = validateVivaQuestionItem(
        {
          questionText: '  Compare B-Trees and B+ Trees in database indexing.  ',
          questionType: 'technical',
          difficulty: 'hard',
          bloomLevel: 'analyze',
          topic: 'Indexing',
          maximumMarks: 12.5,
          expectedAnswer: 'B+ trees store data pointers only in leaf nodes linked sequentially.',
          evaluationCriteria: 'Must contrast leaf linkage and range query efficiency.'
        },
        { difficulty: 'MEDIUM' }
      );
      expect(ok.valid).toBe(true);
      expect(ok.item.questionId).toMatch(/^VQ-/);
      expect(ok.item.questionText).toBe('Compare B-Trees and B+ Trees in database indexing.');
      expect(ok.item.questionType).toBe('TECHNICAL');
      expect(ok.item.difficulty).toBe('HARD');
      expect(ok.item.bloomLevel).toBe('ANALYZE');
      expect(ok.item.maximumMarks).toBe(12.5);
    });

    it('classifies correctness tiers and computes overall viva evaluationStatus accurately', () => {
      expect(classifyEvaluationCorrectness(null, 10)).toBe('PENDING');
      expect(classifyEvaluationCorrectness(8, 10)).toBe('CORRECT');
      expect(classifyEvaluationCorrectness(7.5, 10)).toBe('CORRECT');
      expect(classifyEvaluationCorrectness(5, 10)).toBe('PARTIALLY_CORRECT');
      expect(classifyEvaluationCorrectness(4, 10)).toBe('PARTIALLY_CORRECT');
      expect(classifyEvaluationCorrectness(3.9, 10)).toBe('INCORRECT');

      expect(computeOverallVivaEvaluationStatus({ status: 'SCHEDULED', turns: [] })).toBe('NOT_STARTED');
      expect(
        computeOverallVivaEvaluationStatus({
          status: 'COMPLETED',
          turns: [
            { answeredAt: new Date(), evaluationStatus: 'EVALUATED', aiSuggestedScore: 8 },
            { answeredAt: new Date(), evaluationStatus: 'PENDING_AI_EVALUATION', aiSuggestedScore: null }
          ]
        })
      ).toBe('PENDING_AI_EVALUATION');
      expect(
        computeOverallVivaEvaluationStatus({
          status: 'COMPLETED',
          turns: [
            { answeredAt: new Date(), evaluationStatus: 'EVALUATED', aiSuggestedScore: 8 },
            { answeredAt: new Date(), evaluationStatus: 'EVALUATED', aiSuggestedScore: 9 }
          ]
        })
      ).toBe('EVALUATED');
      expect(computeOverallVivaEvaluationStatus({ status: 'REVIEWED', turns: [] })).toBe('REVIEWED');
    });

    it('strips faculty questions[] answer bank and internal evaluationError from STUDENT view', () => {
      const sanitized = sanitizeVivaForRole(
        {
          status: 'IN_PROGRESS',
          published: false,
          questions: [
            { questionId: 'VQ-1', questionText: 'Secret Q1', expectedAnswer: 'Secret Answer 1' },
            { questionId: 'VQ-2', questionText: 'Secret Q2', expectedAnswer: 'Secret Answer 2' }
          ],
          turns: [
            {
              questionNumber: 1,
              question: 'Secret Q1',
              answeredAt: new Date(),
              evaluationError: 'Internal 429 quota stack detail',
              evaluationResult: {
                awardedMarks: 8,
                maximumMarks: 10,
                correctness: 'CORRECT',
                explanation: 'Hidden reference explanation before completion',
                feedback: 'Great answer'
              }
            }
          ]
        },
        'STUDENT'
      );
      expect(sanitized.questions).toBeUndefined();
      expect(sanitized.turns[0].evaluationError).toBe('');
      expect(sanitized.turns[0].evaluationResult.explanation).toBe('');
      expect(sanitized.turns[0].evaluationResult.feedback).toBe('Great answer');
    });

    it('builds deduplicated Gemini fallback model chain including gemini-3.5-flash-lite', () => {
      expect(buildGeminiModelChain('gemini-4-hydrogen')).toEqual([
        'gemini-4-hydrogen',
        'gemini-3.5-flash-lite'
      ]);
      expect(buildGeminiModelChain('gemini-3.5-flash-lite')).toEqual(['gemini-3.5-flash-lite']);
    });
  });
});
