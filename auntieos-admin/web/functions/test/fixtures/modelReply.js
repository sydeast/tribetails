/**
 * What the model answers with, in the shape the request asked for (#2911): a
 * draft call wants `{ office_notes, message }` and a title call `{ title }`.
 * With no format on the request the text goes back as it is.
 */
function modelReply(req, text, notes = '') {
  const format = req && req.output_config && req.output_config.format;
  if (!format) return text;
  return JSON.stringify('title' in format.schema.properties ? { title: text } : { office_notes: notes, message: text });
}

module.exports = { modelReply };
