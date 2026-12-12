// The waiting-room display never receives phone numbers or the full queue.
function publicAppointment(row) {
  if (!row) return null;
  const { id, appointmentNumber, patientName, status, calledAt } = row;
  return { id, appointmentNumber, patientName, status, calledAt };
}

export function buildDisplayState(rows) {
  const current = rows.find(row => row.status === 'Called');
  const previous = rows.filter(row => row.status === 'Completed' && row.calledAt)
    .sort((a, b) => Date.parse(b.calledAt) - Date.parse(a.calledAt) || b.id - a.id)[0];
  const waitingCount = rows.filter(row => row.status === 'Waiting').length;
  return {
    current: publicAppointment(current),
    latest: publicAppointment(current ?? previous),
    waitingCount,
    latestStatus: current ? 'Called' : previous ? 'Completed' : waitingCount ? 'Waiting' : null
  };
}
