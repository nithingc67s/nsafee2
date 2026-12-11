import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FacultyLayout } from '../components/layouts/RoleLayouts.jsx';
import { ExamAIQuestionPaperGenerator } from '../components/ExamAIQuestionPaperGenerator.jsx';
import { api } from '../services/api.js';

export function AIQuestionGeneratorPage() {
  const navigate = useNavigate();
  const [subjects, setSubjects] = useState([]);

  useEffect(() => {
    api
      .get('/academics/subjects')
      .then((res) => setSubjects(res.data.subjects || []))
      .catch(() => setSubjects([]));
  }, []);

  return (
    <FacultyLayout
      title="Dynamic AI Question Paper Generator"
      subtitle="Institutional fixed templates, dynamic multi-type question structures, syllabus grounding, multi-set generation, and confidential answer keys"
    >
      <ExamAIQuestionPaperGenerator
        subjects={subjects}
        defaultSubjectId={subjects[0]?._id || ''}
        onAttachExamDraft={() => navigate('/faculty/exams')}
      />
    </FacultyLayout>
  );
}
