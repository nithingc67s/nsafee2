import mongoose from 'mongoose';

export const VIVA_ADMISSION_STATUSES = ['WAITING', 'ADMITTED', 'REJECTED', 'LEFT'];

const vivaParticipantSchema = new mongoose.Schema(
  {
    sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Viva', required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    role: { type: String, enum: ['ADMIN', 'FACULTY', 'STUDENT'], required: true },
    admissionStatus: {
      type: String,
      enum: VIVA_ADMISSION_STATUSES,
      default: 'ADMITTED',
      index: true
    },
    admittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    admittedAt: { type: Date, default: null },
    rejectionReason: { type: String, default: '' },
    joinedWaitingRoomAt: { type: Date, default: null },
    joinedAt: { type: Date, default: null },
    leftAt: { type: Date, default: null },
    connectionQuality: {
      type: String,
      enum: ['EXCELLENT', 'GOOD', 'FAIR', 'POOR', 'RECONNECTING', 'OFFLINE'],
      default: 'GOOD'
    },
    micEnabled: { type: Boolean, default: true },
    cameraEnabled: { type: Boolean, default: true },
    reconnectCount: { type: Number, default: 0, min: 0 }
  },
  { timestamps: true }
);

vivaParticipantSchema.index({ sessionId: 1, userId: 1 }, { unique: true });

export default mongoose.models.VivaParticipant ||
  mongoose.model('VivaParticipant', vivaParticipantSchema);
