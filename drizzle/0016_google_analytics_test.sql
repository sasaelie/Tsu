-- Set the test destination without replacing other Google settings.
INSERT INTO analytics_settings (id, data)
VALUES (1, json_object('testId', 'G-8EH0VLSFS9', 'productionId', '', 'searchConsole', ''))
ON CONFLICT(id) DO UPDATE SET data = json_set(analytics_settings.data, '$.testId', 'G-8EH0VLSFS9')
WHERE coalesce(json_extract(analytics_settings.data, '$.testId'), '') = ''
  AND coalesce(json_extract(analytics_settings.data, '$.productionId'), '') <> 'G-8EH0VLSFS9';
