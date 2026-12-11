import mongoose from 'mongoose';

const unitSchema = new mongoose.Schema(
  {
    unitNumber: { type: Number, required: true },
    title: { type: String, required: true, trim: true },
    topics: [{ type: String, trim: true }]
  },
  { _id: false }
);

const subjectSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true, index: true },
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    semester: { type: Number, default: 1, min: 1, max: 16 },
    credits: { type: Number, default: 4, min: 1, max: 12 },
    syllabusSummary: { type: String, default: '' },
    units: { type: [unitSchema], default: [] },
    isActive: { type: Boolean, default: true }
  },
  { timestamps: true }
);

export default mongoose.models.Subject || mongoose.model('Subject', subjectSchema);
