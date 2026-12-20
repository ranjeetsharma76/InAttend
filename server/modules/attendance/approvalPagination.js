// SQL fragments are fixed by route code; client values are bound parameters.
export async function approvalPage(query, params, {select, from, where, args, order}) {
 const page=Number(params.page ?? 1), pageSize=Number(params.pageSize ?? 25);
 if(!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>100||!Number.isSafeInteger((page-1)*pageSize)) {
  throw Object.assign(new Error('Invalid pagination parameters.'),{status:400});
 }
 const total=Number((await query(`SELECT COUNT(*) AS n ${from} WHERE ${where}`,args))[0].n);
 const items=await query(`SELECT ${select} ${from} WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`,[...args,pageSize,(page-1)*pageSize]);
 return {items,total,page,pageSize,totalPages:Math.ceil(total/pageSize),hasMore:page*pageSize<total};
}
