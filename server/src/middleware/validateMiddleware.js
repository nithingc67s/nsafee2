export function validateBody(schema) {
  return (req, res, next) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: parsed.error.issues?.[0]?.message || 'Invalid request payload.',
        details: parsed.error.issues
      });
    }
    req.body = parsed.data;
    return next();
  };
}
