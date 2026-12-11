import mongoose from 'mongoose';

export const ROLES = ['ADMIN', 'FACULTY', 'STUDENT'];

export function normalizeRole(role) {
  const upper = String(role || 'STUDENT').trim().toUpperCase();
  if (upper === 'SUPER_ADMIN') return 'ADMIN';
  if (upper === 'PROCTOR') return 'FACULTY';
  return ROLES.includes(upper) ? upper : 'STUDENT';
}

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, default: 'STUDENT', index: true },
    status: { type: String, enum: ['ACTIVE', 'SUSPENDED', 'PENDING'], default: 'ACTIVE', index: true },
    departmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Department', default: null },
    rollNumber: { type: String, trim: true, default: '' },
    employeeId: { type: String, trim: true, default: '' },
    academicYear: { type: String, trim: true, default: '' },
    batch: { type: String, trim: true, default: '' },
    section: { type: String, trim: true, default: '' },
    phone: { type: String, trim: true, maxlength: 30, default: '' },
    bio: { type: String, trim: true, maxlength: 600, default: '' },
    skills: { type: [String], default: [] },
    projects: {
      type: [
        {
          title: { type: String, trim: true, maxlength: 120 },
          description: { type: String, trim: true, maxlength: 400, default: '' },
          link: { type: String, trim: true, maxlength: 300, default: '' }
        }
      ],
      default: []
    },
    certifications: {
      type: [
        {
          name: { type: String, trim: true, maxlength: 140 },
          issuer: { type: String, trim: true, maxlength: 120, default: '' },
          year: { type: String, trim: true, maxlength: 12, default: '' }
        }
      ],
      default: []
    },
    resumeUrl: { type: String, trim: true, maxlength: 300, default: '' },
    githubUrl: { type: String, trim: true, maxlength: 300, default: '' },
    linkedinUrl: { type: String, trim: true, maxlength: 300, default: '' },
    tokenVersion: { type: Number, default: 0 },
    lastLoginAt: { type: Date, default: null },
    emailVerified: { type: Boolean, default: true },
    failedLoginAttempts: { type: Number, default: 0 },
    lockUntil: { type: Date, default: null },
    passwordResetTokenHash: { type: String, default: null, select: false },
    passwordResetExpiresAt: { type: Date, default: null, select: false },
    notificationPreferences: {
      examAlerts: { type: Boolean, default: true },
      evaluationAlerts: { type: Boolean, default: true },
      proctoringAlerts: { type: Boolean, default: true },
      codingAlerts: { type: Boolean, default: true },
      systemAlerts: { type: Boolean, default: true }
    }
  },
  { timestamps: true }
);

userSchema.pre('validate', function normalizeUserRole() {
  if (this.role) {
    this.role = normalizeRole(this.role);
  }
});

export default mongoose.models.User || mongoose.model('User', userSchema);
