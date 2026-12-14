export const downloadResolvers = {
  queryParameter(
    destination: string,
    parameter = "download",
    value = "1"
  ) {
    const url = new URL(destination);
    url.searchParams.set(parameter, value);

    return url.toString();
  },

  direct(destination: string) {
    return destination;
  },
};
