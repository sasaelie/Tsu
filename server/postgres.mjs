// Adapt the shop's fixed SQL statements. Values always travel as bound parameters.
export function postgresQuery(sql) {
  let index = 0;
  return sql
    .replaceAll("json_extract(data,'$.image')", "(data::jsonb ->> 'image')")
    .replaceAll("json_extract(data, '$.payment')", "(data::jsonb ->> 'payment')")
    .replaceAll("json_each(products.data,'$.mockups')", "jsonb_array_elements_text(products.data::jsonb -> 'mockups') AS mockups(value)")
    .replaceAll("json_set(data,'$.payment','paid')", "jsonb_set(data::jsonb,'{payment}',to_jsonb('paid'::text))::text")
    .replaceAll("json_set(data, '$.payment', ?)", "jsonb_set(data::jsonb,'{payment}',to_jsonb(?::text))::text")
    .replace(/json_patch\((data|storefront\.data),\?\)/g, 'merge_patch($1::jsonb,?::jsonb)::text')
    .replaceAll('ORDER BY rowid DESC','ORDER BY catalog_order DESC')
    .replaceAll('CURRENT_TIMESTAMP',"to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')")
    .replaceAll('CASE WHEN ? THEN','CASE WHEN ?::integer <> 0 THEN')
    .replace(/'(?:''|[^'])*'|\?/g, token => token==='?' ? '$'+(++index) : token);
}

export function shopDatabase(pool) {
  async function transaction(statements) {
    const client = await pool.connect();
    let releaseError;
    try {
      await client.query('BEGIN');
      // SET LOCAL also works with a Supabase transaction pooler.
      await client.query('SET LOCAL search_path = pg_catalog, tsu_preprod');
      const results = [];
      for (const statement of statements) {
        const {rows,rowCount} = await client.query(statement.sql,statement.args);
        results.push({results:rows,meta:{changes:rowCount}});
      }
      await client.query('COMMIT');
      return results;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch (rollbackError) { releaseError = rollbackError; }
      throw error;
    } finally { client.release(releaseError); }
  }
  function statement(sql,args) {
    const query = {sql,args};
    const run = async () => (await transaction([query]))[0];
    return {...query, bind:(...values)=>statement(sql,values), run, all:run,
      first:async ()=>(await run()).results[0] ?? null};
  }
  return {prepare:sql=>statement(postgresQuery(sql),[]), batch:transaction};
}
