export class ValidationError extends Error {}
export class NotFoundError extends Error {}
export class ConflictError extends Error {}

// Indian mobile-number format is a deliberate demo assumption, not a medical rule.
export function validatePatient(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ValidationError('Send a JSON object with patientName and mobileNumber.');
  }
  const name = typeof input.patientName === 'string' ? input.patientName.trim() : '';
  const mobile = typeof input.mobileNumber === 'string' ? input.mobileNumber.trim() : '';
  if (!name || name.length > 100) {
    throw new ValidationError('Patient name must contain 1 to 100 characters.');
  }
  if (!/^\d{10}$/.test(mobile)) {
    throw new ValidationError('Mobile number must contain exactly 10 digits.');
  }
  return { patientName: name, mobileNumber: mobile };
}

export function nextAppointmentId(rows) {
  let max = 0;
  const ids = new Set();
  if (!Array.isArray(rows)) throw new Error('Appointment data must be a JSON array.');
  for (const { id } of rows) {
    if (!Number.isSafeInteger(id) || id < 1 || ids.has(id)) {
      throw new Error('Invalid or duplicate appointment ID in stored data.');
    }
    ids.add(id);
    max = Math.max(max, id);
  }
  if (max === Number.MAX_SAFE_INTEGER) throw new Error('Appointment ID limit reached.');
  return max + 1;
}

export function formatAppointmentNumber(id) {
  return `A${String(id).padStart(3, '0')}`;
}

export function createAppointmentService(crud, clock = () => new Date()) {
  // The generated handlers use asynchronous read-modify-write operations.
  // Serialize reads and writes so overlapping requests cannot allocate the
  // same number or read a partially written file within one Node process.
  let tail = Promise.resolve();
  let doctorStatus = 'Available';
  function serial(task) {
    const result = tail.then(task);
    tail = result.catch(() => {}); // a failed request must not block the queue
    return result;
  }

  // Both manual calls and FIFO calls enforce the same availability rules.
  function callWaiting(rows, appointment) {
    if (doctorStatus === 'On Break') throw new ConflictError('Doctor is on a break. Resume appointments first.');
    if (!appointment) throw new ConflictError('No waiting appointments.');
    if (appointment.status !== 'Waiting') throw new ConflictError('Only a waiting appointment can be called.');
    if (rows.some(row => row.status === 'Called')) throw new ConflictError('Complete the currently called appointment first.');
    return crud.update(appointment.id, { status: 'Called', calledAt: clock().toISOString() });
  }

  return {
    getQueueState: () => serial(async () => ({ appointments: await crud.list(), doctorStatus })),
    setDoctorStatus: status => serial(async () => {
      if (!['Available', 'On Break'].includes(status)) throw new ValidationError('Doctor status must be Available or On Break.');
      if (status === 'On Break' && (await crud.list()).some(row => row.status === 'Called')) {
        throw new ConflictError('Complete the current appointment before taking a break.');
      }
      doctorStatus = status;
      return { doctorStatus };
    }),
    callNext: () => serial(async () => {
      const rows = await crud.list();
      const next = rows.filter(row => row.status === 'Waiting').sort((a,b) => a.id-b.id)[0];
      return callWaiting(rows, next);
    }),
    list: () => serial(() => crud.list()),
    read: (id) => serial(() => crud.read(id)),
    register: (input) => serial(async () => {
      const patient = validatePatient(input);
      const id = nextAppointmentId(await crud.list());
      const appointment = {
        id,
        appointmentNumber: formatAppointmentNumber(id),
        ...patient,
        status: 'Waiting',
        createdAt: clock().toISOString(),
        calledAt: null,
        completedAt: null
      };
      return crud.create(appointment);
    }),
    changeStatus: (id, status) => serial(async () => {
      if (status !== 'Called' && status !== 'Completed') {
        throw new ValidationError('Status must be Called or Completed.');
      }
      const rows = await crud.list();
      const appointment = rows.find((row) => row.id === id);
      if (!appointment) throw new NotFoundError('Appointment not found.');

      if (status === 'Called') return callWaiting(rows, appointment);

      if (appointment.status !== 'Called') {
        throw new ConflictError('Only a called appointment can be completed.');
      }
      return crud.update(id, { status, completedAt: clock().toISOString() });
    })
  };
}
