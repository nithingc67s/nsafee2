import { Type } from '@google/genai';
import { z } from 'zod';
import Viva from '../../../models/Viva.js';
import VivaAnswer from '../../../models/VivaAnswer.js';
import VivaEvaluation from '../../../models/VivaEvaluation.js';
import VivaQuestion from '../../../models/VivaQuestion.js';
import {
  isTranscriptEffectivelyEmpty,
  normalizeLanguageCode,
  readVivaAudioFile,
  saveVivaAudioFile,
  transcribeAudioBuffer
} from '../../../services/speech/speechToTextService.js';
import { generateStructuredJSONWithGemini } from '../services/geminiClient.js';
import { submitGroundedVivaAnswer } from './vivaService.js';

const LiveAnswerEvalZodSchema = z.object({
  suggestedMarks: z.number().min(0),
  feedback: z.string().min(5),
  rubricScores: z
    .object({
      technicalCorrectness: z.number().min(0).max(100).optional(),
      conceptualUnderstanding: z.number().min(0).max(100).optional(),
      examples: z.number().min(0).max(100).optional(),
      completeness: z.number().min(0).max(100).optional(),
      relevance: z.number().min(0).max(100).optional(),
      clarity: z.number().min(0).max(100).optional()
    })
    .optional()
    .default({}),
  strengths: z.array(z.string()).optional().default([]),
  improvementAreas: z.array(z.string()).optional().default([]),
  missingConcepts: z.array(z.string()).optional().default([])
});

const LIVE_ANSWER_EVAL_GEMINI_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    suggestedMarks: { type: Type.NUMBER },
    feedback: { type: Type.STRING },
    rubricScores: {
      type: Type.OBJECT,
      properties: {
        technicalCorrectness: { type: Type.NUMBER },
        conceptualUnderstanding: { type: Type.NUMBER },
        examples: { type: Type.NUMBER },
        completeness: { type: Type.NUMBER },
        relevance: { type: Type.NUMBER },
        clarity: { type: Type.NUMBER }
      }
    },
    strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
    improvementAreas: { type: Type.ARRAY, items: { type: Type.STRING } },
    missingConcepts: { type: Type.ARRAY, items: { type: Type.STRING } }
  },
  required: ['suggestedMarks', 'feedback']
};

function resolveActiveTurn(viva, { questionId = '', questionNumber = null } = {}) {
  const turns = Array.isArray(viva?.turns) ? viva.turns : [];
  if (questionId) {
    const byId = turns.find((t) => String(t.questionId) === String(questionId));
    if (byId) return byId;
  }
  if (questionNumber !== null && questionNumber !== undefined) {
    const byNum = turns.find((t) => Number(t.questionNumber) === Number(questionNumber));
    if (byNum) return byNum;
  }
  return turns.find((t) => !t.answeredAt) || turns[turns.length - 1] || null;
}

/**
 * Step 1 of Mode B (Record Voice Answer):
 * Validates session ownership, session expiry, duplicate submission guard, and audio payload,
 * persists audio in a confined non-public directory, and creates a VivaAnswer record.
 */
export async function uploadVivaAudioAnswer({
  user,
  sessionId,
  audioBuffer,
  mimeType,
  questionId = '',
  questionNumber = null,
  audioDurationSeconds = 0,
  language = 'en-IN',
  answerMode = 'VOICE_AUDIO_RECORDING'
}) {
  const viva = await Viva.findById(sessionId).lean();
  if (!viva) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }
  if (String(viva.studentId) !== String(user._id)) {
    const err = new Error('Only the assigned student can upload voice answers for this viva.');
    err.statusCode = 403;
    err.code = 'FORBIDDEN';
    throw err;
  }
  if (['COMPLETED', 'REVIEWED', 'CANCELLED', 'MISSED'].includes(viva.status)) {
    const err = new Error(`Viva session is already closed (${viva.status}).`);
    err.statusCode = 409;
    err.code = 'VIVA_SESSION_CLOSED';
    throw err;
  }
  if (viva.expiresAt && Date.now() > new Date(viva.expiresAt).getTime()) {
    const err = new Error('This viva session has expired. Audio answers can no longer be uploaded.');
    err.statusCode = 410;
    err.code = 'SESSION_EXPIRED';
    throw err;
  }

  const activeTurn = resolveActiveTurn(viva, { questionId, questionNumber });
  const resolvedQuestionId =
    String(questionId || activeTurn?.questionId || `Q${activeTurn?.questionNumber || 1}`).trim();
  const resolvedQuestionNumber = Number(questionNumber || activeTurn?.questionNumber || 1);

  if (activeTurn?.answeredAt) {
    const err = new Error('This viva question has already been answered and submitted.');
    err.statusCode = 409;
    err.code = 'DUPLICATE_SUBMISSION';
    throw err;
  }

  const existingSubmitted = await VivaAnswer.findOne({
    sessionId: viva._id,
    studentId: user._id,
    questionId: resolvedQuestionId,
    isSubmitted: true
  }).lean();
  if (existingSubmitted) {
    const err = new Error('A finalized answer has already been submitted for this question.');
    err.statusCode = 409;
    err.code = 'DUPLICATE_SUBMISSION';
    throw err;
  }

  const savedFile = saveVivaAudioFile({
    sessionId: viva._id,
    studentId: user._id,
    buffer: audioBuffer,
    mimeType
  });

  const answerDoc = await VivaAnswer.create({
    sessionId: viva._id,
    studentId: user._id,
    questionId: resolvedQuestionId,
    questionNumber: resolvedQuestionNumber,
    answerMode:
      answerMode === 'VOICE_AUTO_TRANSCRIBE' || answerMode === 'LIVE_VOICE'
        ? answerMode
        : 'VOICE_AUDIO_RECORDING',
    audioFilePath: savedFile.storedPath,
    audioMimeType: savedFile.mimeType,
    audioSizeBytes: savedFile.sizeBytes,
    audioDurationSeconds: Math.max(0, Number(audioDurationSeconds || 0)),
    language: normalizeLanguageCode(language || viva.voiceLanguage || 'en-IN'),
    processingStatus: 'UPLOADED',
    evaluationStatus: 'PENDING',
    maxMarks: Number(activeTurn?.maxScore || 10),
    isSubmitted: false
  });

  return answerDoc;
}

/**
 * Step 2 of Mode B (or Fallback for Mode A):
 * Transcribes either an existing uploaded VivaAnswer (by answerId) OR a freshly uploaded audio buffer
 * using the genuine multi-provider STT service. Updates processingStatus cleanly.
 */
export async function transcribeVivaAnswerRecord({
  user,
  sessionId,
  answerId = '',
  audioBuffer = null,
  mimeType = '',
  questionId = '',
  questionNumber = null,
  audioDurationSeconds = 0,
  language = 'en-IN',
  preferredProvider = ''
}) {
  let answerDoc = null;
  let bufferToTranscribe = audioBuffer;
  let effectiveMime = mimeType;

  if (answerId) {
    answerDoc = await VivaAnswer.findById(answerId);
    if (!answerDoc || String(answerDoc.sessionId) !== String(sessionId)) {
      const err = new Error('Uploaded audio answer record not found for this session.');
      err.statusCode = 404;
      err.code = 'ANSWER_NOT_FOUND';
      throw err;
    }
    if (user.role === 'STUDENT' && String(answerDoc.studentId) !== String(user._id)) {
      const err = new Error('Forbidden.');
      err.statusCode = 403;
      err.code = 'FORBIDDEN';
      throw err;
    }
    if (!bufferToTranscribe) {
      bufferToTranscribe = readVivaAudioFile(answerDoc.audioFilePath);
      effectiveMime = answerDoc.audioMimeType || 'audio/webm';
    }
  } else if (audioBuffer) {
    answerDoc = await uploadVivaAudioAnswer({
      user,
      sessionId,
      audioBuffer,
      mimeType,
      questionId,
      questionNumber,
      audioDurationSeconds,
      language
    });
    effectiveMime = answerDoc.audioMimeType;
  } else {
    const err = new Error('Either an answerId or an audio file is required for transcription.');
    err.statusCode = 400;
    err.code = 'VALIDATION_ERROR';
    throw err;
  }

  answerDoc.processingStatus = 'TRANSCRIBING';
  answerDoc.errorMessage = '';
  await answerDoc.save();

  try {
    const sttResult = await transcribeAudioBuffer({
      audioBuffer: bufferToTranscribe,
      mimeType: effectiveMime,
      language: normalizeLanguageCode(language || answerDoc.language || 'en-IN'),
      preferredProvider
    });

    answerDoc.originalTranscript = sttResult.transcript;
    answerDoc.transcribedAnswer = sttResult.transcript;
    answerDoc.sttProvider = sttResult.provider;
    answerDoc.sttModel = sttResult.model;
    answerDoc.language = sttResult.language;
    answerDoc.processingStatus = 'TRANSCRIBED';
    answerDoc.errorMessage = '';
    await answerDoc.save();

    return {
      answer: answerDoc.toObject(),
      transcript: sttResult.transcript,
      provider: sttResult.provider,
      model: sttResult.model,
      language: sttResult.language
    };
  } catch (err) {
    answerDoc.processingStatus = 'FAILED';
    answerDoc.errorMessage = String(err?.message || 'Transcription failed.').slice(0, 500);
    await answerDoc.save();
    throw err;
  }
}

/**
 * Step 3 (Unified Voice Evaluation Pipeline):
 * Finalizes either a Mode A (Auto-Transcribed) or Mode B (Recorded Audio) answer,
 * validates non-empty transcript & allowTranscriptEdit policy, runs real AI Viva evaluation
 * via submitGroundedVivaAnswer, and persists linked VivaAnswer + VivaEvaluation records.
 */
export async function submitVoiceVivaAnswer({
  user,
  sessionId,
  answerId = '',
  reviewedTranscript = '',
  answerMode = 'VOICE_AUDIO_RECORDING',
  questionId = '',
  questionNumber = null,
  audioDurationSeconds = 0,
  language = 'en-IN'
}) {
  const viva = await Viva.findById(sessionId).lean();
  if (!viva) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }
  if (String(viva.studentId) !== String(user._id)) {
    const err = new Error('Forbidden.');
    err.statusCode = 403;
    err.code = 'FORBIDDEN';
    throw err;
  }
  if (viva.expiresAt && Date.now() > new Date(viva.expiresAt).getTime()) {
    const err = new Error('This viva session has expired.');
    err.statusCode = 410;
    err.code = 'SESSION_EXPIRED';
    throw err;
  }

  let answerDoc = null;
  if (answerId) {
    answerDoc = await VivaAnswer.findById(answerId);
    if (!answerDoc || String(answerDoc.sessionId) !== String(sessionId)) {
      const err = new Error('Voice answer record not found.');
      err.statusCode = 404;
      err.code = 'ANSWER_NOT_FOUND';
      throw err;
    }
    if (String(answerDoc.studentId) !== String(user._id)) {
      const err = new Error('Forbidden.');
      err.statusCode = 403;
      err.code = 'FORBIDDEN';
      throw err;
    }
    if (answerDoc.isSubmitted) {
      const err = new Error('This voice answer has already been submitted.');
      err.statusCode = 409;
      err.code = 'DUPLICATE_SUBMISSION';
      throw err;
    }
  }

  const allowEdit = viva.allowTranscriptEdit !== false;
  const candidateTranscript =
    answerDoc && !allowEdit && answerDoc.originalTranscript
      ? answerDoc.originalTranscript
      : String(reviewedTranscript || answerDoc?.transcribedAnswer || '').trim();

  if (isTranscriptEffectivelyEmpty(candidateTranscript) || candidateTranscript.length < 3) {
    const err = new Error(
      'Transcribed answer is empty or too short. Please record or speak a clear response before submitting.'
    );
    err.statusCode = 400;
    err.code = 'EMPTY_TRANSCRIPTION';
    throw err;
  }

  const activeTurn = resolveActiveTurn(viva, {
    questionId: questionId || answerDoc?.questionId || '',
    questionNumber: questionNumber ?? answerDoc?.questionNumber ?? null
  });
  const targetQuestionId = String(
    questionId || answerDoc?.questionId || activeTurn?.questionId || `Q${activeTurn?.questionNumber || 1}`
  ).trim();
  const targetQuestionNumber = Number(questionNumber ?? answerDoc?.questionNumber ?? activeTurn?.questionNumber ?? 1);

  if (!answerDoc) {
    // Check duplicate guard for Mode A (Web Speech API auto-transcribed)
    const dup = await VivaAnswer.findOne({
      sessionId: viva._id,
      studentId: user._id,
      questionId: targetQuestionId,
      isSubmitted: true
    }).lean();
    if (dup) {
      const err = new Error('An answer has already been submitted for this viva question.');
      err.statusCode = 409;
      err.code = 'DUPLICATE_SUBMISSION';
      throw err;
    }

    answerDoc = await VivaAnswer.create({
      sessionId: viva._id,
      studentId: user._id,
      questionId: targetQuestionId,
      questionNumber: targetQuestionNumber,
      answerMode:
        answerMode === 'VOICE_AUTO_TRANSCRIBE' || answerMode === 'LIVE_VOICE' || answerMode === 'TEXT'
          ? answerMode
          : 'VOICE_AUTO_TRANSCRIBE',
      audioDurationSeconds: Math.max(0, Number(audioDurationSeconds || 0)),
      language: normalizeLanguageCode(language || viva.voiceLanguage || 'en-IN'),
      originalTranscript: candidateTranscript,
      transcribedAnswer: candidateTranscript,
      sttProvider: answerMode === 'VOICE_AUTO_TRANSCRIBE' ? 'web_speech_api' : '',
      processingStatus: 'EVALUATING',
      evaluationStatus: 'EVALUATING',
      maxMarks: Number(activeTurn?.maxScore || 10),
      isSubmitted: false
    });
  } else {
    answerDoc.transcribedAnswer = candidateTranscript;
    answerDoc.processingStatus = 'EVALUATING';
    answerDoc.evaluationStatus = 'EVALUATING';
    await answerDoc.save();
  }

  try {
    const updatedViva = await submitGroundedVivaAnswer({
      user,
      vivaId: sessionId,
      answerText: candidateTranscript,
      responseMode: 'VOICE',
      transcript: candidateTranscript,
      audioDurationSeconds: Number(answerDoc.audioDurationSeconds || audioDurationSeconds || 0),
      questionId: targetQuestionId,
      questionNumber: targetQuestionNumber
    });

    const evaluatedTurn = (updatedViva.turns || []).find(
      (t) =>
        (targetQuestionId && String(t.questionId) === targetQuestionId) ||
        Number(t.questionNumber) === targetQuestionNumber
    );

    const isPendingAI = evaluatedTurn?.evaluationStatus === 'PENDING_AI_EVALUATION';
    answerDoc.processingStatus = isPendingAI ? 'PENDING_AI_EVALUATION' : 'EVALUATED';
    answerDoc.evaluationStatus = isPendingAI ? 'PENDING_AI_EVALUATION' : 'EVALUATED';
    answerDoc.marksAwarded = evaluatedTurn?.aiSuggestedScore ?? null;
    answerDoc.maxMarks = Number(evaluatedTurn?.maxScore || answerDoc.maxMarks || 10);
    answerDoc.isSubmitted = true;
    answerDoc.submittedAt = evaluatedTurn?.answeredAt || new Date();
    answerDoc.errorMessage = evaluatedTurn?.evaluationError || '';
    await answerDoc.save();

    let evaluationDoc = null;
    if (evaluatedTurn) {
      evaluationDoc = await VivaEvaluation.findOneAndUpdate(
        { sessionId: viva._id, studentId: user._id, questionId: targetQuestionId },
        {
          $set: {
            answerId: answerDoc._id,
            questionText: evaluatedTurn.question || '',
            studentResponse: candidateTranscript,
            rubricScores: {
              technicalCorrectness: evaluatedTurn.evaluationBreakdown?.technicalCorrectness ?? null,
              conceptualUnderstanding: evaluatedTurn.evaluationBreakdown?.conceptualUnderstanding ?? null,
              examples: evaluatedTurn.evaluationBreakdown?.problemSolving ?? null,
              completeness: evaluatedTurn.evaluationBreakdown?.completeness ?? null,
              relevance: evaluatedTurn.evaluationBreakdown?.relevance ?? null,
              clarity: evaluatedTurn.evaluationBreakdown?.clarity ?? null
            },
            aiSuggestedMarks: evaluatedTurn.aiSuggestedScore ?? null,
            maxMarks: Number(evaluatedTurn.maxScore || 10),
            aiFeedback: evaluatedTurn.aiFeedback || '',
            strengths: evaluatedTurn.strengths || [],
            improvementAreas: evaluatedTurn.improvementAreas || [],
            missingConcepts: evaluatedTurn.missingConcepts || [],
            status: isPendingAI ? 'PENDING' : 'AI_SUGGESTED'
          }
        },
        { upsert: true, returnDocument: 'after' }
      ).lean();
    }

    return {
      viva: updatedViva,
      answer: answerDoc.toObject(),
      evaluation: evaluationDoc,
      evaluationPending: isPendingAI
    };
  } catch (err) {
    if (answerDoc && !answerDoc.isSubmitted) {
      answerDoc.processingStatus = answerDoc.transcribedAnswer ? 'TRANSCRIBED' : 'FAILED';
      answerDoc.evaluationStatus = 'FAILED';
      answerDoc.errorMessage = String(err?.message || 'Answer submission failed.').slice(0, 500);
      await answerDoc.save().catch(() => {});
    }
    throw err;
  }
}

/**
 * Evaluates a student's verbal/transcribed response during a Live Video Viva against
 * the active question & rubric. Saves VivaEvaluation strictly as AI_SUGGESTED (advisory);
 * faculty approval is required before marks become official.
 */
export async function evaluateLiveVivaQuestionAnswer({
  user,
  sessionId,
  questionId = '',
  questionText = '',
  studentAnswer = '',
  maxMarks = 10
}) {
  const viva = await Viva.findById(sessionId)
    .populate('subjectId', 'code name syllabusSummary')
    .lean();
  if (!viva) {
    const err = new Error('Viva session not found.');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  const cleanAnswer = String(studentAnswer || '').trim();
  if (isTranscriptEffectivelyEmpty(cleanAnswer) || cleanAnswer.length < 3) {
    const err = new Error('A non-empty transcribed student answer is required for AI evaluation.');
    err.statusCode = 400;
    err.code = 'EMPTY_TRANSCRIPTION';
    throw err;
  }

  const syllabusQ = (viva.syllabusQuestions || []).find(
    (q) => questionId && String(q.questionId) === String(questionId)
  );
  const dbQ = questionId
    ? await VivaQuestion.findOne({ sessionId: viva._id, questionId: String(questionId) }).lean()
    : null;

  const resolvedQuestionId =
    String(questionId || syllabusQ?.questionId || dbQ?.questionId || `LVQ-${Date.now().toString(36)}`).trim();
  const resolvedQuestionText = String(
    questionText || dbQ?.questionText || syllabusQ?.question || viva.activePromptQuestion || ''
  ).trim();

  if (!resolvedQuestionText) {
    const err = new Error('Active viva question text is required to evaluate the response.');
    err.statusCode = 400;
    err.code = 'QUESTION_REQUIRED';
    throw err;
  }

  const safeMaxMarks = Math.max(1, Math.min(100, Number(maxMarks || dbQ?.maximumMarks || 10)));
  const expectedKeyPoints = dbQ?.expectedKeyPoints?.length
    ? dbQ.expectedKeyPoints
    : syllabusQ?.expectedKeyPoints || [];
  const expectedAnswer = dbQ?.expectedAnswer || '';
  const rubricText =
    dbQ?.evaluationCriteria ||
    viva.evaluationCriteria ||
    'Technical correctness, conceptual understanding, relevant examples, completeness, and clarity.';

  const prompt = [
    `Evaluate this spoken university viva examination response for "${viva.subjectId?.code || ''} — ${viva.subjectId?.name || viva.title}".`,
    `Question: ${resolvedQuestionText}`,
    expectedAnswer ? `Expected Reference Answer: ${expectedAnswer}` : '',
    expectedKeyPoints.length > 0 ? `Expected Key Points: ${expectedKeyPoints.join('; ')}` : '',
    `Evaluation Rubric: ${rubricText}`,
    `Maximum Marks for this Question: ${safeMaxMarks}`,
    `Student Spoken Transcript: ${cleanAnswer}`,
    'IMPORTANT GRADING RULES:',
    '- Evaluate purely on technical correctness, conceptual understanding, use of examples, completeness, and relevance.',
    '- Do NOT award marks merely because speech was transcribed; empty, off-topic, or technically wrong answers must receive low or 0 marks.',
    '- Do NOT penalize Indian English accents, spoken phrasing, or minor speech-to-text transcription errors when the technical meaning is clear.',
    `- Return valid JSON with suggestedMarks (0 to ${safeMaxMarks}), feedback, rubricScores (0-100 each), strengths, improvementAreas, missingConcepts.`
  ]
    .filter(Boolean)
    .join('\n');

  const aiRes = await generateStructuredJSONWithGemini({
    user,
    feature: 'LIVE_VIVA_ANSWER_EVALUATION',
    systemInstruction:
      'You are an academic AI Viva Examiner assisting faculty during a live oral examination. Your marks are strictly advisory and must be justified against the rubric.',
    prompt,
    responseSchema: LIVE_ANSWER_EVAL_GEMINI_SCHEMA,
    zodSchema: LiveAnswerEvalZodSchema,
    containsPersonalData: true,
    cacheable: false,
    metadata: { vivaId: String(viva._id), questionId: resolvedQuestionId }
  });

  const clampedMarks = Number(
    Math.max(0, Math.min(safeMaxMarks, Number(aiRes.data.suggestedMarks || 0))).toFixed(2)
  );

  const answerDoc = await VivaAnswer.create({
    sessionId: viva._id,
    studentId: viva.studentId,
    questionId: resolvedQuestionId,
    questionNumber: Math.max(1, (await VivaAnswer.countDocuments({ sessionId: viva._id })) + 1),
    answerMode: 'LIVE_VOICE',
    transcribedAnswer: cleanAnswer,
    originalTranscript: cleanAnswer,
    processingStatus: 'EVALUATED',
    evaluationStatus: 'EVALUATED',
    marksAwarded: clampedMarks,
    maxMarks: safeMaxMarks,
    isSubmitted: false
  });

  const evalDoc = await VivaEvaluation.create({
    sessionId: viva._id,
    answerId: answerDoc._id,
    questionId: resolvedQuestionId,
    questionText: resolvedQuestionText,
    studentId: viva.studentId,
    studentResponse: cleanAnswer,
    rubricScores: {
      technicalCorrectness: aiRes.data.rubricScores?.technicalCorrectness ?? null,
      conceptualUnderstanding: aiRes.data.rubricScores?.conceptualUnderstanding ?? null,
      examples: aiRes.data.rubricScores?.examples ?? null,
      completeness: aiRes.data.rubricScores?.completeness ?? null,
      relevance: aiRes.data.rubricScores?.relevance ?? null,
      clarity: aiRes.data.rubricScores?.clarity ?? null
    },
    aiSuggestedMarks: clampedMarks,
    maxMarks: safeMaxMarks,
    aiFeedback: aiRes.data.feedback,
    strengths: (aiRes.data.strengths || []).slice(0, 6),
    improvementAreas: (aiRes.data.improvementAreas || []).slice(0, 6),
    missingConcepts: (aiRes.data.missingConcepts || []).slice(0, 6),
    status: 'AI_SUGGESTED'
  });

  return {
    advisory: true,
    answer: answerDoc.toObject(),
    evaluation: evalDoc.toObject()
  };
}
